/**
 * Reads the JSON Schema a page wants its answer to follow, and hands on only what the engine can hold an answer
 * to.
 *
 * The engine's library passes over what it does not know: given a `pattern` or an `allOf` it reports no error
 * and writes an answer that follows nothing. So a schema is read against the list of what is understood, and a
 * schema that asks for anything else is refused: a page is told no, never given an answer that only looks
 * checked. The limits keep a schema from costing more than a moment: an enum of 50,000 values takes seconds to
 * compile, and a repetition of a million never ends well.
 *
 * The grammar writes every property an object names and every item an array lists first, and no property that
 * is not named unless the schema allows others. A count of properties or items that cannot be kept that way is
 * refused as well: the library would write the answer all the same and put the count right by itself.
 *
 * One thing is taken more loosely than the schema says it: `oneOf` is written as `anyOf`, as a choice. An
 * answer follows one of the choices; when two of them overlap it may follow both.
 *
 * Two things are understood that the grammar itself does not write:
 * - a range of whole numbers that is short is written as the list of those numbers, which the grammar does hold;
 * - any other range of numbers is kept beside the schema and checked against the answer once it is written
 *   (`withinBounds`). An answer outside it is not handed to the page.
 *
 * What comes out is the page's schema again, made of new objects: nothing of the page's own object goes to the
 * engine.
 *
 * Pure: this file imports nothing.
 */

/** How deep a schema may nest: the answer itself is level 1. */
export const MAX_SCHEMA_DEPTH = 6;
/** How many schemas, properties and enum values one schema may hold in all. */
export const MAX_SCHEMA_NODES = 200;
/** The longest a schema may be, written out as JSON. */
export const MAX_SCHEMA_LENGTH = 16 * 1024;
/** The most items an array may be asked to have, and the most properties an open object. */
export const MAX_REPEATED_ITEMS = 64;
/** The longest a string may be asked to be. */
export const MAX_REPEATED_LENGTH = 1024;
/** A range of whole numbers with no more values than this is written out as a list of them. */
export const MAX_LISTED_RANGE = 64;

export type Scalar = string | number | boolean | null;
export type ScalarType = 'string' | 'number' | 'integer' | 'boolean' | 'null';
export type StringFormat = 'date-time' | 'time' | 'date';

/** A plain value of one of these types, with nothing more said about it. */
export interface PlainSchema {
  readonly type: ScalarType | readonly ScalarType[];
}

/**
 * A number. The grammar writes any number: the bounds are for `withinBounds`, after the answer is written.
 * `minimum` and `maximum` are the least and the greatest it may be, and `exclusive…` ones it may not reach.
 */
export interface NumberSchema {
  readonly type: 'number' | 'integer';
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly exclusiveMaximum?: number;
}

export interface TextSchema {
  readonly type: 'string';
  readonly minLength?: number;
  readonly maxLength?: number;
}

export interface FormatSchema {
  readonly type: 'string';
  readonly format: StringFormat;
}

export interface ConstSchema {
  readonly const: Scalar;
}

export interface EnumSchema {
  readonly enum: readonly Scalar[];
}

/** One of several. A page's `anyOf` is read as this too: an answer that follows one of them follows `anyOf`. */
export interface ChoiceSchema {
  readonly oneOf: readonly Schema[];
}

export interface ObjectSchema {
  readonly type: 'object';
  /** Every property is written, in this order, whatever the page's `required` says. */
  readonly properties?: Readonly<Record<string, Schema>>;
  /** Left out, it is `false`: an object has the properties named and no others. */
  readonly additionalProperties?: boolean | Schema;
  readonly minProperties?: number;
  readonly maxProperties?: number;
}

export interface ArraySchema {
  readonly type: 'array';
  readonly items?: Schema;
  readonly prefixItems?: readonly Schema[];
  readonly minItems?: number;
  readonly maxItems?: number;
}

/** A schema the host can hold an answer to. */
export type Schema =
  | PlainSchema
  | NumberSchema
  | TextSchema
  | FormatSchema
  | ConstSchema
  | EnumSchema
  | ChoiceSchema
  | ObjectSchema
  | ArraySchema;

/**
 * Why a schema is refused:
 * - `shape`: it is not a JSON Schema (a value of the wrong kind where the standard wants another), or nothing
 *   could ever follow it.
 * - `unsupported`: it asks for something the host cannot hold an answer to.
 * - `limit`: it is too deep, too large, or repeats too often.
 */
export type SchemaProblem = 'shape' | 'unsupported' | 'limit';

export type SchemaRead =
  | {
      readonly ok: true;
      readonly schema: Schema;
      /** Some number in it has a range the grammar does not hold: check the answer with `withinBounds`. */
      readonly bounded: boolean;
    }
  | { readonly ok: false; readonly problem: SchemaProblem };

/** Words of a schema that say something to a person and nothing about the answer. They are read past. */
const NOTES: ReadonlySet<string> = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'description',
  'default',
  'examples',
]);
const SCALAR_TYPES: ReadonlySet<unknown> = new Set<ScalarType>([
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]);
const FORMATS: ReadonlySet<unknown> = new Set<StringFormat>(['date-time', 'time', 'date']);
const BOUNDS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'] as const;

/** A problem found while reading, thrown to the top of `readSchema` and nowhere else. */
interface Refused {
  readonly refused: SchemaProblem;
}

function refuse(problem: SchemaProblem): never {
  const refused: Refused = { refused: problem };
  throw refused;
}

function isRefused(value: unknown): value is Refused {
  return typeof value === 'object' && value !== null && 'refused' in value;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is Scalar {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

/** Whether a plain value is of a plain type, as JSON Schema counts types: a whole number is a `number` too. */
function isOfType(value: Scalar, type: ScalarType): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
  }
}

/** A count in a schema: a whole number from 0 to `max`. Left out, it is `undefined`. */
function countOf(value: unknown, max: number): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return refuse('shape');
  }
  return value > max ? refuse('limit') : value;
}

/** A lowest and a highest count, each optional, the lowest never above the highest. */
function rangeOf(
  low: unknown,
  high: unknown,
  max: number,
): { readonly low: number | undefined; readonly high: number | undefined } {
  const range = { low: countOf(low, max), high: countOf(high, max) };
  if (range.low !== undefined && range.high !== undefined && range.low > range.high) {
    return refuse('shape');
  }
  return range;
}

/** A bound of a number in a schema. Left out, it is `undefined`. */
function boundOf(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  // An older draft wrote `exclusiveMinimum: true`. It is a number here, or it is no bound.
  return typeof value === 'number' && Number.isFinite(value) ? value : refuse('shape');
}

/** `{ [name]: value }` when there is a value and nothing when there is none: no key is written as `undefined`. */
function given<K extends string, V>(name: K, value: V | undefined): { readonly [key in K]?: V } {
  return value === undefined ? {} : ({ [name]: value } as { readonly [key in K]: V });
}

/** Refuses a schema that says anything but what `known` lists, notes left aside. */
function only(schema: Readonly<Record<string, unknown>>, known: readonly string[]): void {
  for (const key of Object.keys(schema)) {
    if (!known.includes(key) && !NOTES.has(key)) {
      refuse('unsupported');
    }
  }
}

/** The plain types a `type` names, one or a list. Anything else in it is refused. */
function scalarTypes(type: unknown): readonly ScalarType[] {
  const named: readonly unknown[] = Array.isArray(type) ? type : [type];
  // There are five plain types, and a list names each once at most.
  if (!named.length || named.length > SCALAR_TYPES.size) {
    return refuse('shape');
  }
  if (!named.every((each) => SCALAR_TYPES.has(each))) {
    // An object or an array in a list has nowhere to say what it holds; a type nobody knows cannot be written.
    return refuse(named.every((each) => typeof each === 'string') ? 'unsupported' : 'shape');
  }
  return named as readonly ScalarType[];
}

/**
 * Checks an object's `required`. Every property that is described is written, so it is kept already, as long
 * as it names nothing else: a property that must be there and is not described could never be written.
 */
function checkRequired(required: unknown, names: readonly string[]): void {
  if (required === undefined) {
    return;
  }
  // A name may stand in it once, so it is never longer than the list of properties.
  if (!Array.isArray(required) || required.length > names.length) {
    refuse('shape');
  }
  for (const name of required as readonly unknown[]) {
    if (typeof name !== 'string') {
      refuse('shape');
    }
    if (!names.includes(name as string)) {
      refuse('unsupported');
    }
  }
}

/** The bounds a schema gives a number, as they were written. */
interface Bounds {
  readonly minimum: number | undefined;
  readonly maximum: number | undefined;
  /** The number must be above this. */
  readonly above: number | undefined;
  /** The number must be below this. */
  readonly below: number | undefined;
}

/** The least and the greatest whole number inside some bounds. An end that is open is infinite. */
function wholeRange(bounds: Bounds): { readonly least: number; readonly greatest: number } {
  return {
    least: Math.max(
      bounds.minimum === undefined ? -Infinity : Math.ceil(bounds.minimum),
      bounds.above === undefined ? -Infinity : Math.floor(bounds.above) + 1,
    ),
    greatest: Math.min(
      bounds.maximum === undefined ? Infinity : Math.floor(bounds.maximum),
      bounds.below === undefined ? Infinity : Math.ceil(bounds.below) - 1,
    ),
  };
}

/** Whether no number at all is inside some bounds. */
function isEmptyRange(bounds: Bounds): boolean {
  const low = Math.max(bounds.minimum ?? -Infinity, bounds.above ?? -Infinity);
  const high = Math.min(bounds.maximum ?? Infinity, bounds.below ?? Infinity);
  // Two bounds that meet leave one number, unless one of them is a bound the number may not reach.
  return low > high || (low === high && (bounds.above === low || bounds.below === high));
}

interface Reader {
  readonly read: (value: unknown, depth: number) => Schema;
  /** Whether what was read holds a range of numbers the grammar cannot write. */
  readonly bounded: () => boolean;
}

/** Reads schemas and keeps count of them. One reader reads one schema of a page, from its top. */
function createReader(): Reader {
  let nodes = 0;
  let length = 0;
  let bounded = false;
  const node = (): void => {
    nodes += 1;
    if (nodes > MAX_SCHEMA_NODES) {
      refuse('limit');
    }
  };
  /** Counts a name or a text the schema holds. A schema is refused before anything long in it is copied. */
  const text = (value: string): void => {
    length += value.length;
    if (length > MAX_SCHEMA_LENGTH) {
      refuse('limit');
    }
  };

  /** A plain value a schema names, in `const` or `enum`. An object or a list there is more than is written. */
  function scalar(value: unknown): Scalar {
    if (!isScalar(value)) {
      return refuse('unsupported');
    }
    if (typeof value === 'string') {
      text(value);
    }
    return value;
  }

  /**
   * The values a `const` or an `enum` names. A `type` beside them, as schemas often have it, says nothing new
   * as long as every value is of it. A value that is not could never be the answer.
   */
  function named(schema: Readonly<Record<string, unknown>>, values: readonly unknown[]): Scalar[] {
    const types = schema['type'] === undefined ? null : scalarTypes(schema['type']);
    return values.map((each) => {
      node();
      const value = scalar(each);
      if (types && !types.some((type) => isOfType(value, type))) {
        return refuse('shape');
      }
      return value;
    });
  }

  function list(value: unknown, depth: number): readonly Schema[] {
    if (!Array.isArray(value)) {
      return refuse('shape');
    }
    return (value as readonly unknown[]).map((each) => read(each, depth));
  }

  function object(schema: Readonly<Record<string, unknown>>, depth: number): Schema {
    only(schema, [
      'type',
      'properties',
      'required',
      'additionalProperties',
      'minProperties',
      'maxProperties',
    ]);
    const written = schema['properties'];
    if (written !== undefined && !isRecord(written)) {
      return refuse('shape');
    }
    const names = written === undefined ? [] : Object.keys(written);
    const properties =
      written === undefined
        ? undefined
        : Object.fromEntries(
            names.map((name) => {
              text(name);
              return [name, read(written[name], depth + 1)];
            }),
          );
    checkRequired(schema['required'], names);
    const others = schema['additionalProperties'];
    const additionalProperties =
      others === undefined || typeof others === 'boolean' ? others : read(others, depth + 1);
    const { low, high } = rangeOf(
      schema['minProperties'],
      schema['maxProperties'],
      MAX_REPEATED_ITEMS,
    );
    // Every named property is written, and others only where the schema allows them: fewer than the named
    // ones cannot be kept to, and neither can more where no others are allowed.
    const open = additionalProperties !== undefined && additionalProperties !== false;
    if (
      (high !== undefined && high < names.length) ||
      (low !== undefined && low > names.length && !open)
    ) {
      return refuse('unsupported');
    }
    return {
      type: 'object',
      ...given('properties', properties),
      ...given('additionalProperties', additionalProperties),
      ...given('minProperties', low),
      ...given('maxProperties', high),
    };
  }

  function array(schema: Readonly<Record<string, unknown>>, depth: number): Schema {
    only(schema, ['type', 'items', 'prefixItems', 'minItems', 'maxItems']);
    const items = schema['items'] === undefined ? undefined : read(schema['items'], depth + 1);
    const prefixItems =
      schema['prefixItems'] === undefined ? undefined : list(schema['prefixItems'], depth + 1);
    const { low, high } = rangeOf(schema['minItems'], schema['maxItems'], MAX_REPEATED_ITEMS);
    // Every item listed first is written: fewer than those cannot be kept to.
    if (high !== undefined && prefixItems !== undefined && high < prefixItems.length) {
      return refuse('unsupported');
    }
    return {
      type: 'array',
      ...given('items', items),
      ...given('prefixItems', prefixItems),
      ...given('minItems', low),
      ...given('maxItems', high),
    };
  }

  function string(schema: Readonly<Record<string, unknown>>): Schema {
    only(schema, ['type', 'minLength', 'maxLength', 'format']);
    const format = schema['format'];
    if (format !== undefined) {
      if (typeof format !== 'string') {
        return refuse('shape');
      }
      // A format the grammar cannot write (`email`, `uri`…) would be passed over, and so would a length
      // beside a format it can.
      if (
        !FORMATS.has(format) ||
        schema['minLength'] !== undefined ||
        schema['maxLength'] !== undefined
      ) {
        return refuse('unsupported');
      }
      return { type: 'string', format: format as StringFormat };
    }
    const { low, high } = rangeOf(schema['minLength'], schema['maxLength'], MAX_REPEATED_LENGTH);
    return { type: 'string', ...given('minLength', low), ...given('maxLength', high) };
  }

  function number(schema: Readonly<Record<string, unknown>>, type: 'number' | 'integer'): Schema {
    only(schema, ['type', ...BOUNDS]);
    const bounds: Bounds = {
      minimum: boundOf(schema['minimum']),
      maximum: boundOf(schema['maximum']),
      above: boundOf(schema['exclusiveMinimum']),
      below: boundOf(schema['exclusiveMaximum']),
    };
    if (Object.values(bounds).every((bound) => bound === undefined)) {
      return { type };
    }
    if (isEmptyRange(bounds)) {
      return refuse('shape');
    }
    if (type === 'integer') {
      const { least, greatest } = wholeRange(bounds);
      if (least > greatest) {
        return refuse('shape');
      }
      if (greatest - least < MAX_LISTED_RANGE) {
        // Few enough to name each: then the grammar itself keeps the answer in the range.
        return {
          enum: Array.from({ length: greatest - least + 1 }, (_, at) => {
            node();
            return least + at;
          }),
        };
      }
    }
    bounded = true;
    return {
      type,
      ...given('minimum', bounds.minimum),
      ...given('maximum', bounds.maximum),
      ...given('exclusiveMinimum', bounds.above),
      ...given('exclusiveMaximum', bounds.below),
    };
  }

  /** A schema that names its values or its choices outright, or `null` when it is described by its `type`. */
  function outright(value: Readonly<Record<string, unknown>>, depth: number): Schema | null {
    if ('const' in value) {
      only(value, ['const', 'type']);
      const [one] = named(value, [value['const']]);
      return { const: one ?? null };
    }
    if ('enum' in value) {
      only(value, ['enum', 'type']);
      const values = value['enum'];
      if (!Array.isArray(values) || !values.length) {
        return refuse('shape');
      }
      return { enum: named(value, values as readonly unknown[]) };
    }
    for (const word of ['oneOf', 'anyOf'] as const) {
      if (word in value) {
        only(value, [word]);
        const choices = list(value[word], depth + 1);
        return choices.length ? { oneOf: choices } : refuse('shape');
      }
    }
    return null;
  }

  function typed(value: Readonly<Record<string, unknown>>, depth: number): Schema {
    const type = value['type'];
    if (Array.isArray(type)) {
      only(value, ['type']);
      return { type: [...scalarTypes(type)] };
    }
    switch (type) {
      case 'object':
        return object(value, depth);
      case 'array':
        return array(value, depth);
      case 'string':
        return string(value);
      case 'number':
      case 'integer':
        return number(value, type);
      case 'boolean':
      case 'null':
        only(value, ['type']);
        return { type };
      default:
        // No `type` at all means "anything", and a type nobody knows cannot be written.
        return refuse(type === undefined || typeof type === 'string' ? 'unsupported' : 'shape');
    }
  }

  function read(value: unknown, depth: number): Schema {
    if (!isRecord(value)) {
      // `true` and `false` are schemas too ("anything" and "nothing"), and neither can be written.
      return refuse(typeof value === 'boolean' ? 'unsupported' : 'shape');
    }
    if (depth > MAX_SCHEMA_DEPTH) {
      return refuse('limit');
    }
    node();
    return outright(value, depth) ?? typed(value, depth);
  }

  return { read, bounded: () => bounded };
}
/** The schema an answer must follow, as the host can hold an answer to it, or why the page's is refused. */
export function readSchema(value: unknown): SchemaRead {
  try {
    const reader = createReader();
    const schema = reader.read(value, 1);
    return JSON.stringify(schema).length > MAX_SCHEMA_LENGTH
      ? { ok: false, problem: 'limit' }
      : { ok: true, schema, bounded: reader.bounded() };
  } catch (error) {
    if (isRefused(error)) {
      return { ok: false, problem: error.refused };
    }
    // A getter that throws, a proxy: whatever it was, it was no schema.
    return { ok: false, problem: 'shape' };
  }
}

/** Whether a choice of a `oneOf` can be what describes a value, going by the kind of value alone. */
function describes(schema: Schema, value: unknown): boolean {
  if ('const' in schema) {
    return schema.const === value;
  }
  if ('enum' in schema) {
    return schema.enum.includes(value as Scalar);
  }
  if ('oneOf' in schema) {
    return schema.oneOf.some((each) => describes(each, value));
  }
  if (schema.type === 'object') {
    return isRecord(value);
  }
  if (schema.type === 'array') {
    return Array.isArray(value);
  }
  const types: readonly ScalarType[] =
    typeof schema.type === 'string' ? [schema.type] : schema.type;
  return isScalar(value) && types.some((type) => isOfType(value, type));
}

function objectWithin(schema: ObjectSchema, value: Readonly<Record<string, unknown>>): boolean {
  const properties = schema.properties ?? {};
  const others = schema.additionalProperties;
  return Object.entries(value).every(([name, each]) => {
    const described = Object.hasOwn(properties, name) ? properties[name] : undefined;
    if (described) {
      return withinBounds(described, each);
    }
    return typeof others !== 'object' || withinBounds(others, each);
  });
}

function arrayWithin(schema: ArraySchema, value: readonly unknown[]): boolean {
  const first = schema.prefixItems ?? [];
  return value.every((each, at) => {
    const described = first[at] ?? schema.items;
    return !described || withinBounds(described, each);
  });
}

function numberWithin(range: NumberSchema, value: number): boolean {
  return (
    (range.minimum === undefined || value >= range.minimum) &&
    (range.maximum === undefined || value <= range.maximum) &&
    (range.exclusiveMinimum === undefined || value > range.exclusiveMinimum) &&
    (range.exclusiveMaximum === undefined || value < range.exclusiveMaximum)
  );
}

/**
 * Whether every number of an answer is inside the range its schema gives it. The grammar keeps an answer to
 * everything else a schema says, so nothing else is looked at: a value that is not what the schema describes at
 * all is passed, since it is not this function's to judge.
 */
export function withinBounds(schema: Schema, value: unknown): boolean {
  if ('const' in schema || 'enum' in schema) {
    return true;
  }
  if ('oneOf' in schema) {
    const fitting = schema.oneOf.filter((each) => describes(each, value));
    return !fitting.length || fitting.some((each) => withinBounds(each, value));
  }
  if (schema.type === 'object') {
    return !isRecord(value) || objectWithin(schema as ObjectSchema, value);
  }
  if (schema.type === 'array') {
    return !Array.isArray(value) || arrayWithin(schema as ArraySchema, value);
  }
  if ((schema.type === 'number' || schema.type === 'integer') && typeof value === 'number') {
    // A plain number has no bounds, and then every number is inside them.
    return numberWithin(schema as NumberSchema, value);
  }
  return true;
}
