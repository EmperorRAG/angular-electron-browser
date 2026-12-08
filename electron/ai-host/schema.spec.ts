import { describe, expect, it } from 'vitest';
import {
  MAX_LISTED_RANGE,
  MAX_REPEATED_ITEMS,
  MAX_REPEATED_LENGTH,
  MAX_SCHEMA_DEPTH,
  MAX_SCHEMA_LENGTH,
  MAX_SCHEMA_NODES,
  readSchema,
  type Schema,
  withinBounds,
} from './schema';

const refused = (problem: string): { ok: false; problem: string } => ({ ok: false, problem });
/** What reading gives for a schema that is handed on as `schema`, with no range left to check. */
const read = (schema: unknown): { ok: true; schema: unknown; bounded: false } => ({
  ok: true,
  schema,
  bounded: false,
});

/** The schema as read, for a test that goes on to use it. */
function schemaOf(page: unknown): Schema {
  const result = readSchema(page);
  if (!result.ok) {
    throw new Error(`refused: ${result.problem}`);
  }
  return result.schema;
}

/** Schemas nested `levels` deep: each level an object with one property. */
function nested(levels: number): unknown {
  return levels <= 1
    ? { type: 'string' }
    : { type: 'object', properties: { in: nested(levels - 1) } };
}

describe('readSchema', () => {
  it('reads the plain types, alone and as a list', () => {
    for (const type of ['string', 'number', 'integer', 'boolean', 'null']) {
      expect(readSchema({ type })).toEqual(read({ type }));
    }
    expect(readSchema({ type: ['string', 'null'] })).toEqual(read({ type: ['string', 'null'] }));
  });

  it('reads an object, an array, and what they hold', () => {
    const schema = {
      type: 'object',
      properties: {
        harbour: { type: 'string', minLength: 1, maxLength: 40 },
        tides: {
          type: 'array',
          items: { type: 'object', properties: { at: { type: 'string', format: 'time' } } },
          minItems: 1,
          maxItems: 4,
        },
        state: { enum: ['rising', 'falling', 3, true, null] },
        moon: { const: 'full' },
        wind: { oneOf: [{ type: 'null' }, { type: 'number' }] },
        pair: { type: 'array', prefixItems: [{ type: 'number' }, { type: 'number' }] },
        notes: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 3 },
      },
      additionalProperties: false,
    };
    expect(readSchema(schema)).toEqual(read(schema));
  });

  it('reads past the words that say something to a person only', () => {
    expect(
      readSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: 'https://tides.example/answer',
        $comment: 'For the tide table.',
        title: 'Answer',
        description: 'Whether the tide is in.',
        default: false,
        examples: [true],
        type: 'boolean',
      }),
    ).toEqual(read({ type: 'boolean' }));
  });

  it('takes `required` for kept already, since every property is always written', () => {
    expect(
      readSchema({
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'number' } },
        required: ['a'],
      }),
    ).toEqual(
      read({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'number' } } }),
    );
    // A property that must be there and is not described could never be written.
    expect(
      readSchema({ type: 'object', properties: { a: { type: 'string' } }, required: ['c'] }),
    ).toEqual(refused('unsupported'));
    expect(readSchema({ type: 'object', required: ['a'] })).toEqual(refused('shape'));
    expect(readSchema({ type: 'object', properties: {}, required: 'a' })).toEqual(refused('shape'));
    expect(
      readSchema({ type: 'object', properties: { a: { type: 'string' } }, required: [1] }),
    ).toEqual(refused('shape'));
  });

  it('hands on new objects, never the page’s own', () => {
    const inner = { type: 'string' };
    const page = { type: 'object', properties: { a: inner } };
    const schema = schemaOf(page) as typeof page;
    expect(schema).toEqual(page);
    expect(schema).not.toBe(page);
    expect(schema.properties).not.toBe(page.properties);
    expect(schema.properties.a).not.toBe(inner);
  });

  it('keeps a property called __proto__ a property', () => {
    const page: unknown = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"type":"string"}}}',
    );
    const { properties } = schemaOf(page) as { properties: object };
    expect(Object.keys(properties)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(properties)).toBe(Object.prototype);
  });

  it('takes a type beside an enum or a const as said already, when every value is of it', () => {
    expect(readSchema({ type: 'string', enum: ['rising', 'falling'] })).toEqual(
      read({ enum: ['rising', 'falling'] }),
    );
    expect(readSchema({ type: ['integer', 'null'], enum: [1, 2, null] })).toEqual(
      read({ enum: [1, 2, null] }),
    );
    expect(readSchema({ type: 'number', const: 4 })).toEqual(read({ const: 4 }));
    // Nothing could follow these: a value named is not of the type named.
    expect(readSchema({ type: 'string', enum: ['rising', 3] })).toEqual(refused('shape'));
    expect(readSchema({ type: 'integer', const: 1.5 })).toEqual(refused('shape'));
    expect(readSchema({ type: 'object', enum: ['a'] })).toEqual(refused('unsupported'));
  });

  it('reads `anyOf` as a choice: an answer that follows one of them follows it', () => {
    expect(readSchema({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toEqual(
      read({ oneOf: [{ type: 'string' }, { type: 'null' }] }),
    );
    expect(readSchema({ anyOf: [{ type: 'string' }], oneOf: [{ type: 'null' }] })).toEqual(
      refused('unsupported'),
    );
  });

  it('writes a short range of whole numbers as the list of them', () => {
    expect(readSchema({ type: 'integer', minimum: 1, maximum: 5 })).toEqual(
      read({ enum: [1, 2, 3, 4, 5] }),
    );
    expect(readSchema({ type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 4 })).toEqual(
      read({ enum: [1, 2, 3] }),
    );
    // A bound that is no whole number still leaves whole numbers on its inner side.
    expect(readSchema({ type: 'integer', minimum: 0.5, maximum: 2.5 })).toEqual(
      read({ enum: [1, 2] }),
    );
    expect(readSchema({ type: 'integer', exclusiveMinimum: 0.5, maximum: 1 })).toEqual(
      read({ enum: [1] }),
    );
    expect(readSchema({ type: 'integer', minimum: -1, maximum: -1 })).toEqual(read({ enum: [-1] }));
    expect(readSchema({ type: 'integer', minimum: 1, maximum: MAX_LISTED_RANGE })).toMatchObject({
      ok: true,
      bounded: false,
    });
  });

  it('keeps any other range of numbers beside the schema, to check the answer against', () => {
    expect(readSchema({ type: 'number', minimum: 0, maximum: 5 })).toEqual({
      ok: true,
      schema: { type: 'number', minimum: 0, maximum: 5 },
      bounded: true,
    });
    expect(readSchema({ type: 'number', exclusiveMinimum: 0 })).toEqual({
      ok: true,
      schema: { type: 'number', exclusiveMinimum: 0 },
      bounded: true,
    });
    // Whole numbers with one end open, or too many of them to list.
    expect(readSchema({ type: 'integer', minimum: 0 })).toEqual({
      ok: true,
      schema: { type: 'integer', minimum: 0 },
      bounded: true,
    });
    expect(readSchema({ type: 'integer', minimum: 0, maximum: MAX_LISTED_RANGE })).toEqual({
      ok: true,
      schema: { type: 'integer', minimum: 0, maximum: MAX_LISTED_RANGE },
      bounded: true,
    });
    // Anywhere in the schema.
    expect(
      readSchema({ type: 'object', properties: { rating: { type: 'number', maximum: 5 } } }),
    ).toMatchObject({ ok: true, bounded: true });
  });

  it('refuses a range no number is in', () => {
    const empty: unknown[] = [
      { type: 'number', minimum: 5, maximum: 4 },
      { type: 'number', exclusiveMinimum: 5, maximum: 5 },
      { type: 'number', minimum: 5, exclusiveMaximum: 5 },
      { type: 'integer', minimum: 5, maximum: 4 },
      { type: 'integer', exclusiveMinimum: 4, exclusiveMaximum: 5 },
      { type: 'integer', minimum: 4.2, maximum: 4.8 },
    ];
    for (const schema of empty) {
      expect(readSchema(schema), JSON.stringify(schema)).toEqual(refused('shape'));
    }
    expect(readSchema({ type: 'number', minimum: 5, maximum: 5 })).toMatchObject({ ok: true });
  });

  it('refuses what the grammar would pass over without a word', () => {
    const passedOver: unknown[] = [
      { type: 'string', pattern: '^[a-z]+$' },
      { type: 'string', format: 'email' },
      { type: 'string', format: 'date', maxLength: 10 },
      { type: 'number', multipleOf: 2 },
      { type: ['number', 'null'], minimum: 0 },
      { allOf: [{ type: 'string' }] },
      { not: { type: 'string' } },
      { $ref: '#/$defs/answer' },
      { type: 'object', $defs: { answer: { type: 'string' } } },
      { type: 'object', patternProperties: { '^a': { type: 'string' } } },
      { type: 'object', propertyNames: { maxLength: 3 } },
      { type: 'array', uniqueItems: true },
      { type: 'array', contains: { type: 'number' } },
      { enum: ['a', 'b'], minLength: 1 },
      { oneOf: [{ type: 'string' }], type: 'string' },
      { type: ['string', 'object'] },
      { type: 'tuple' },
      { const: { a: 1 } },
      { enum: ['a', ['b']] },
      {},
      true,
      false,
    ];
    for (const schema of passedOver) {
      expect(readSchema(schema), JSON.stringify(schema)).toEqual(refused('unsupported'));
    }
  });

  it('refuses a count of properties or items that the grammar could not keep', () => {
    const two = { a: { type: 'string' }, b: { type: 'string' } };
    const first = [{ type: 'string' }, { type: 'number' }];
    const cannot: unknown[] = [
      // Both named properties are always written: at most one of them cannot be kept to.
      { type: 'object', properties: two, maxProperties: 1 },
      { type: 'object', properties: two, maxProperties: 0 },
      { type: 'object', properties: two, additionalProperties: true, maxProperties: 1 },
      // No property but the named ones is written: at least three cannot be kept to.
      { type: 'object', properties: two, minProperties: 3 },
      { type: 'object', properties: two, additionalProperties: false, minProperties: 3 },
      { type: 'object', minProperties: 1 },
      // Every item listed first is written.
      { type: 'array', prefixItems: first, maxItems: 1 },
      { type: 'array', prefixItems: first, items: { type: 'string' }, maxItems: 0 },
    ];
    for (const schema of cannot) {
      expect(readSchema(schema), JSON.stringify(schema)).toEqual(refused('unsupported'));
    }
    const can: unknown[] = [
      { type: 'object', properties: two, maxProperties: 2 },
      { type: 'object', properties: two, minProperties: 2 },
      { type: 'object', properties: two, minProperties: 1, maxProperties: 5 },
      // Others are allowed, so there can be more than the named ones.
      { type: 'object', properties: two, additionalProperties: true, minProperties: 3 },
      {
        type: 'object',
        properties: two,
        additionalProperties: { type: 'number' },
        minProperties: 3,
      },
      { type: 'object', additionalProperties: true, minProperties: 1 },
      { type: 'object', maxProperties: 0 },
      { type: 'array', prefixItems: first, maxItems: 2 },
      { type: 'array', prefixItems: first, minItems: 5 },
      { type: 'array', maxItems: 0 },
    ];
    for (const schema of can) {
      expect(readSchema(schema).ok, JSON.stringify(schema)).toBe(true);
    }
  });

  it('refuses a regular expression and everything else that is no schema', () => {
    const wrong: unknown[] = [
      /^[a-z]+$/,
      undefined,
      null,
      'string',
      7,
      [],
      [{ type: 'string' }],
      { type: 7 },
      { type: [] },
      { type: ['string', 7] },
      { type: ['string', 'string', 'string', 'string', 'string', 'string'] },
      { enum: [] },
      { enum: 'a' },
      { oneOf: [] },
      { oneOf: { type: 'string' } },
      { type: 'object', properties: [] },
      { type: 'array', prefixItems: { type: 'string' } },
      { type: 'array', items: 7 },
      { type: 'string', minLength: -1 },
      { type: 'string', minLength: 1.5 },
      { type: 'string', maxLength: '3' },
      { type: 'string', minLength: 4, maxLength: 3 },
      { type: 'array', minItems: 3, maxItems: 2 },
      { type: 'string', format: 7 },
      { type: 'number', minimum: '0' },
      { type: 'number', exclusiveMinimum: true },
      { type: 'number', maximum: Number.POSITIVE_INFINITY },
      { enum: [Number.NaN] },
      { const: Number.POSITIVE_INFINITY },
    ];
    for (const schema of wrong) {
      const result = readSchema(schema);
      expect(result.ok, String(JSON.stringify(schema))).toBe(false);
      // A number that is no number is not a plain value that could be written.
      expect(['shape', 'unsupported']).toContain(result.ok ? '' : result.problem);
    }
    expect(readSchema(/^[a-z]+$/)).toEqual(refused('unsupported'));
    expect(readSchema('string')).toEqual(refused('shape'));
    expect(readSchema({ type: 'string', minLength: 4, maxLength: 3 })).toEqual(refused('shape'));
  });

  it('takes a schema that is as deep as allowed and refuses one level more', () => {
    expect(readSchema(nested(MAX_SCHEMA_DEPTH)).ok).toBe(true);
    expect(readSchema(nested(MAX_SCHEMA_DEPTH + 1))).toEqual(refused('limit'));
  });

  it('ends at a schema that holds itself', () => {
    const loop: Record<string, unknown> = { type: 'object' };
    loop['properties'] = { again: loop };
    expect(readSchema(loop)).toEqual(refused('limit'));
    const list: Record<string, unknown> = { type: 'array' };
    list['items'] = list;
    expect(readSchema(list)).toEqual(refused('limit'));
  });

  it('counts schemas, properties and enum values against one limit', () => {
    const properties = (count: number): Record<string, unknown> =>
      Object.fromEntries(Array.from({ length: count }, (_, at) => [`p${at}`, { type: 'null' }]));
    // The object itself is one.
    expect(readSchema({ type: 'object', properties: properties(MAX_SCHEMA_NODES - 1) }).ok).toBe(
      true,
    );
    expect(readSchema({ type: 'object', properties: properties(MAX_SCHEMA_NODES) })).toEqual(
      refused('limit'),
    );
    const values = (count: number): number[] => Array.from({ length: count }, (_, at) => at);
    expect(readSchema({ enum: values(MAX_SCHEMA_NODES - 1) }).ok).toBe(true);
    expect(readSchema({ enum: values(MAX_SCHEMA_NODES) })).toEqual(refused('limit'));
    expect(
      readSchema({ oneOf: Array.from({ length: MAX_SCHEMA_NODES }, () => ({ type: 'null' })) }),
    ).toEqual(refused('limit'));
    // A range that is written out as a list counts as the list it becomes.
    const rating = { type: 'integer', minimum: 1, maximum: MAX_LISTED_RANGE };
    expect(
      readSchema({ type: 'array', prefixItems: Array.from({ length: 4 }, () => rating) }),
    ).toEqual(refused('limit'));
  });

  it('refuses a repetition longer than it allows', () => {
    expect(readSchema({ type: 'array', maxItems: MAX_REPEATED_ITEMS }).ok).toBe(true);
    expect(readSchema({ type: 'array', maxItems: MAX_REPEATED_ITEMS + 1 })).toEqual(
      refused('limit'),
    );
    expect(readSchema({ type: 'array', minItems: 100_000 })).toEqual(refused('limit'));
    expect(readSchema({ type: 'string', maxLength: MAX_REPEATED_LENGTH }).ok).toBe(true);
    expect(readSchema({ type: 'string', minLength: 1_000_000 })).toEqual(refused('limit'));
    expect(
      readSchema({ type: 'object', additionalProperties: true, minProperties: 1_000 }),
    ).toEqual(refused('limit'));
  });

  it('refuses a schema whose names and texts are too long together', () => {
    const half = 'a'.repeat(MAX_SCHEMA_LENGTH / 2);
    expect(readSchema({ enum: [half, `${half}a`] })).toEqual(refused('limit'));
    expect(readSchema({ const: 'a'.repeat(MAX_SCHEMA_LENGTH + 1) })).toEqual(refused('limit'));
    expect(
      readSchema({
        type: 'object',
        properties: { ['a'.repeat(MAX_SCHEMA_LENGTH + 1)]: { type: 'null' } },
      }),
    ).toEqual(refused('limit'));
    // Short enough to be read, too long written out: the quotes and the words of the schema count there.
    expect(readSchema({ const: 'a'.repeat(MAX_SCHEMA_LENGTH) })).toEqual(refused('limit'));
    expect(readSchema({ const: 'a'.repeat(MAX_SCHEMA_LENGTH - 100) }).ok).toBe(true);
  });

  it('answers a schema that throws when it is read with a refusal, not with the error', () => {
    const trap = {
      get type(): string {
        throw new Error('read me and fail');
      },
    };
    expect(readSchema(trap)).toEqual(refused('shape'));
  });
});

describe('withinBounds', () => {
  it('holds a number to the range its schema gives it', () => {
    const rating = schemaOf({ type: 'number', minimum: 0, maximum: 5 });
    expect(withinBounds(rating, 0)).toBe(true);
    expect(withinBounds(rating, 2.5)).toBe(true);
    expect(withinBounds(rating, 5)).toBe(true);
    expect(withinBounds(rating, -0.1)).toBe(false);
    expect(withinBounds(rating, 5.1)).toBe(false);

    const open = schemaOf({ type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 1 });
    expect(withinBounds(open, 0.5)).toBe(true);
    expect(withinBounds(open, 0)).toBe(false);
    expect(withinBounds(open, 1)).toBe(false);

    const count = schemaOf({ type: 'integer', minimum: 0 });
    expect(withinBounds(count, 1_000_000)).toBe(true);
    expect(withinBounds(count, -1)).toBe(false);
  });

  it('finds the numbers inside objects, lists and choices', () => {
    const schema = schemaOf({
      type: 'object',
      properties: {
        rating: { type: 'number', minimum: 0, maximum: 5 },
        scores: { type: 'array', items: { type: 'number', maximum: 10 } },
        pair: {
          type: 'array',
          prefixItems: [{ type: 'number', minimum: 1 }],
          items: { type: 'number', maximum: 0 },
        },
        wind: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
        notes: { type: 'object', additionalProperties: { type: 'number', maximum: 3 } },
      },
    });
    const good = {
      rating: 4,
      scores: [1, 10],
      pair: [1, 0, -5],
      wind: null,
      notes: { a: 3 },
    };
    expect(withinBounds(schema, good)).toBe(true);
    expect(withinBounds(schema, { ...good, wind: 12 })).toBe(true);
    expect(withinBounds(schema, { ...good, rating: 6 })).toBe(false);
    expect(withinBounds(schema, { ...good, scores: [1, 11] })).toBe(false);
    expect(withinBounds(schema, { ...good, pair: [0, 0] })).toBe(false);
    expect(withinBounds(schema, { ...good, pair: [1, 1] })).toBe(false);
    expect(withinBounds(schema, { ...good, wind: -1 })).toBe(false);
    expect(withinBounds(schema, { ...good, notes: { a: 4 } })).toBe(false);
  });

  it('passes what has no range, and what the schema does not describe at all', () => {
    expect(withinBounds(schemaOf({ type: 'number' }), 1e9)).toBe(true);
    expect(withinBounds(schemaOf({ type: 'string' }), 'anything')).toBe(true);
    expect(withinBounds(schemaOf({ enum: [1, 2] }), 3)).toBe(true);
    expect(withinBounds(schemaOf({ const: 1 }), 3)).toBe(true);
    // Not this function's to judge: the grammar keeps the kinds.
    const rating = schemaOf({ type: 'number', minimum: 0 });
    expect(withinBounds(rating, 'minus one')).toBe(true);
    expect(withinBounds(schemaOf({ type: 'object', properties: { a: rating } }), [-1])).toBe(true);
    expect(withinBounds(schemaOf({ type: 'array', items: rating }), { a: -1 })).toBe(true);
    expect(withinBounds(schemaOf({ oneOf: [rating] }), 'minus one')).toBe(true);
  });

  it('does not take a property of every object for one the schema describes', () => {
    const schema = schemaOf({
      type: 'object',
      properties: { a: { type: 'number', minimum: 0 } },
      additionalProperties: true,
    });
    expect(withinBounds(schema, { a: 1, toString: -1, constructor: -1 })).toBe(true);
  });
});
