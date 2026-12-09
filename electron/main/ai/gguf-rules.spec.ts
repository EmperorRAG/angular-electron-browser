import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ANSWER_RESERVE } from '../../ai-host/sessions';
import { TURN_MARKERS } from '../../ai-host/turn-markers';
import {
  ggufFile,
  type GgufSpec,
  type GgufValue,
  int32s,
  joined,
  lengthAnd,
  modelFile,
  type ModelSpec,
  PLAIN_VOCABULARY,
  text,
  texts,
  TOKEN,
  u32,
  u64,
  uint32,
  withMarkers,
} from '../../testing/gguf';
import { seededRandom } from '../../testing/random';
import { CATALOGUE, CHAT_FORMATS } from './catalogue';
import { GGUF_LIMITS, GGUF_TYPE, readGgufHeader } from './gguf-header';
import {
  ADDED_CONTEXT_TOKENS,
  ARCHITECTURES,
  type HeaderRefusal,
  judgeModelFile,
  LEAST_CONTEXT_TOKENS,
  MEMORY_TENTHS,
  type ModelFileFacts,
  type ModelFileVerdict,
  TOKENIZERS,
} from './gguf-rules';

/** The tests' own model: a real file, of 1.2 MB. */
const STORIES = path.resolve(__dirname, '../../../e2e/fixtures/models/stories260K.gguf');

const GIB = 1024 ** 3;
/** A computer with room for every file a test makes. */
const MEMORY = 64 * GIB;

/** A verdict in a word: what a model is taken for, why a file is refused, or `more`. */
type Short = ModelFileFacts | HeaderRefusal | 'more';

function short(verdict: ModelFileVerdict): Short {
  switch (verdict.kind) {
    case 'model':
      return verdict.facts;
    case 'refused':
      return verdict.reason;
    default:
      return 'more';
  }
}

/** What a whole file is taken for. */
const judged = (file: Uint8Array, memory = MEMORY): Short =>
  short(judgeModelFile(file, file.byteLength, memory));
/** What a file is taken for that says this of itself. */
const made = (spec: ModelSpec = {}, memory = MEMORY): Short => judged(modelFile(spec), memory);

// Templates as files have them, shortened: programs in a language of their own. Oriel looks for a mark in
// their text and runs none of them.
const CHATML_TEMPLATE =
  "{% for message in messages %}{{ '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}" +
  "{% endfor %}{{ '<|im_start|>assistant\\n' }}";
const GEMMA_TEMPLATE =
  "{{ bos_token }}{% for message in messages %}{{ '<|turn>' + message.role + '\\n' + message.content + '<turn|>\\n' }}" +
  "{% endfor %}{{ '<|turn>model\\n' }}";

type Vocabulary = NonNullable<ModelSpec['vocabulary']>;
const andTokens = (...more: Vocabulary): Vocabulary => [...PLAIN_VOCABULARY, ...more];

const CHATML_VOCABULARY = andTokens(['<|im_start|>', TOKEN.control], ['<|im_end|>', TOKEN.control]);
const GEMMA_VOCABULARY = andTokens(['<|turn>', TOKEN.control], ['<turn|>', TOKEN.control]);
/** A model that was taught ChatML's turns, and one that was taught Gemma 4's. */
const CHATML: ModelSpec = { template: CHATML_TEMPLATE, vocabulary: CHATML_VOCABULARY };
const GEMMA: ModelSpec = { template: GEMMA_TEMPLATE, vocabulary: GEMMA_VOCABULARY };

const PLAIN_MODEL: ModelFileFacts = { architecture: 'llama', format: 'plain', contextTokens: 4096 };
const CHATML_MODEL: ModelFileFacts = {
  architecture: 'llama',
  format: 'chatml',
  contextTokens: 4096,
};

describe('what Oriel makes of a model file', () => {
  it('takes a whole model to talk with, and says how it is written to and how long a conversation may be', () => {
    expect(made()).toEqual(PLAIN_MODEL);
    expect(made(CHATML)).toEqual(CHATML_MODEL);
    expect(made(GEMMA)).toEqual({ ...PLAIN_MODEL, format: 'gemma4' });
    // As the files are that people have: Qwen 3.5 with ChatML's turns, Gemma 4 with its own.
    expect(
      made({ ...CHATML, architecture: 'qwen35', tokenizer: 'gpt2', contextLength: 262_144 }),
    ).toEqual({ architecture: 'qwen35', format: 'chatml', contextTokens: 8192 });
    expect(
      made({ ...GEMMA, architecture: 'gemma4', tokenizer: 'gemma4', contextLength: 131_072 }),
    ).toEqual({ architecture: 'gemma4', format: 'gemma4', contextTokens: 8192 });
  });

  it('reads the tests’ own model as a plain one, and as taught turns once its vocabulary has their markers', () => {
    const stories = readFileSync(STORIES);
    const plain: ModelFileFacts = { architecture: 'llama', format: 'plain', contextTokens: 2048 };
    expect(judged(stories)).toEqual(plain);

    const chatml = withMarkers(stories, {
      markers: TURN_MARKERS.chatml,
      places: [510, 511],
      template: CHATML_TEMPLATE,
    });
    expect(judged(chatml)).toEqual({ ...plain, format: 'chatml' });
    const gemma = withMarkers(stories, {
      markers: TURN_MARKERS.gemma4,
      places: [3, 511],
      template: GEMMA_TEMPLATE,
    });
    expect(judged(gemma)).toEqual({ ...plain, format: 'gemma4' });
    // The copies are whole files: each is read to its last byte, with every tensor where it was.
    const before = readGgufHeader(stories, stories.byteLength);
    for (const copy of [chatml, gemma]) {
      const after = readGgufHeader(copy, copy.byteLength);
      expect(after.ok && after.header.dataEnd).toBe(copy.byteLength);
      expect(after.ok && after.header.tensors).toEqual(before.ok && before.header.tensors);
      expect(after.ok && after.header.entries.size).toBe(20);
    }
    // The same markers as tokens that plain text can come out as: no model for Oriel.
    for (const kind of [TOKEN.normal, TOKEN.userDefined]) {
      expect(
        judged(
          withMarkers(stories, {
            markers: TURN_MARKERS.chatml,
            places: [510, 511],
            template: CHATML_TEMPLATE,
            kind,
          }),
        ),
        String(kind),
      ).toBe('unknown');
    }
  });

  describe('of which only the beginning was given', () => {
    const file = modelFile(CHATML);
    const read = readGgufHeader(file, file.byteLength);
    const headerEnd = read.ok ? read.header.headerEnd : 0;

    it('asks for more until the header is all there', () => {
      expect(headerEnd).toBeGreaterThan(200);
      for (let length = 0; length < headerEnd; length += 1) {
        expect(
          judgeModelFile(file.subarray(0, length), file.byteLength, MEMORY),
          `${length} bytes`,
        ).toEqual({ kind: 'more' });
      }
      expect(short(judgeModelFile(file.subarray(0, headerEnd), file.byteLength, MEMORY))).toEqual(
        CHATML_MODEL,
      );
    });

    it('asks for no more of a file that ends there', () => {
      for (let length = 0; length < file.byteLength; length += 1) {
        expect(judgeModelFile(file.subarray(0, length), length, MEMORY), `${length} bytes`).toEqual(
          { kind: 'refused', reason: 'not-a-model' },
        );
      }
    });

    it('asks for no more once it was given as much as a header may be long', () => {
      // A list of a million texts of a megabyte each: a header that never ends within its limit.
      const long = new Uint8Array(GGUF_LIMITS.headerBytes);
      const start = joined([
        ggufFile({ entryCount: 1, data: false }),
        lengthAnd('endless.list'),
        u32(GGUF_TYPE.array),
        u32(GGUF_TYPE.string),
        u64(GGUF_LIMITS.listEntries),
      ]);
      long.set(start);
      const view = new DataView(long.buffer);
      for (
        let at = start.byteLength;
        at + 8 <= long.byteLength;
        at += 8 + GGUF_LIMITS.stringBytes
      ) {
        view.setUint32(at, GGUF_LIMITS.stringBytes, true);
      }
      expect(judgeModelFile(long.subarray(0, 4096), 2 ** 40, MEMORY)).toEqual({ kind: 'more' });
      expect(judgeModelFile(long, 2 ** 40, MEMORY)).toEqual({
        kind: 'refused',
        reason: 'not-a-model',
      });
    });
  });

  it('says of a file that is no model file, or a damaged one, that it is none', () => {
    const none = (file: Uint8Array, what: string): void => {
      expect(judged(file), what).toBe('not-a-model');
    };
    none(new Uint8Array(0), 'an empty file');
    none(new TextEncoder().encode('These are words, not weights. '.repeat(8)), 'a text');
    none(new TextEncoder().encode('PK\u0003\u0004' + '\u0000'.repeat(60)), 'an archive');
    none(modelFile({ more: [['general.architecture', text('llama')]] }), 'a key twice');
    none(modelFile({ more: [['general name', text('A model')]] }), 'a key that is none');
    none(modelFile({ more: [['general.alignment', uint32(24)]] }), 'an alignment that is none');
    none(modelFile({ more: [['some.flag', { type: 'raw', bytes: u32(13) }]] }), 'a type of value');
    none(
      modelFile({ tensors: [{ name: 'weights', dimensions: [32], type: 0, offset: 64 }] }),
      'a tensor in a place of its own',
    );
    none(
      modelFile({
        tensors: [
          { name: 'weights', dimensions: [32], type: 0 },
          { name: 'weights', dimensions: [32], type: 0 },
        ],
      }),
      'a tensor twice',
    );
    none(ggufFile({ entryCount: GGUF_LIMITS.keys + 1 }), 'more keys than a header may have');
    none(ggufFile({ tensorCount: GGUF_LIMITS.tensors + 1 }), 'more tensors than a header may have');
    // A model whose last bytes are missing: its header is whole and says where its tensors end.
    const whole = modelFile();
    none(whole.subarray(0, whole.byteLength - 1), 'a file that was cut short');
  });

  it('says of a model file of another kind than it reads that it does not know it', () => {
    // An older or a newer form of the format.
    for (const version of [1, 2, 4]) {
      expect(judged(ggufFile({ version })), `version ${version}`).toBe('unknown');
    }
    // Weights stored in a way the engine has no name for.
    for (const type of [4, 43, 1000]) {
      expect(
        made({ tensors: [{ name: 'weights', dimensions: [32], type }] }),
        `tensor type ${type}`,
      ).toBe('unknown');
    }
  });

  it('refuses a part of a model before it looks at anything else', () => {
    const parts: NonNullable<GgufSpec['entries']> = [
      ['split.no', { type: 'uint16', value: 0 }],
      ['split.count', { type: 'uint16', value: 3 }],
      ['split.tensors.count', { type: 'int32', value: 700 }],
    ];
    expect(made({ more: parts })).toBe('split');
    for (const [key, value] of parts) {
      expect(made({ more: [[key, value]] }), String(key)).toBe('split');
    }
    // Whatever else it says of itself, and however little room there is for it.
    expect(
      made(
        { more: parts, type: 'adapter', architecture: 'bert', tokenizer: 'bert', tensors: [] },
        1,
      ),
    ).toBe('split');
    // A key that only has the word in it is no such key.
    expect(made({ more: [['general.split.note', text('whole')]] })).toEqual(PLAIN_MODEL);
  });

  it('takes a file that says it is a model, or says nothing of it, and none that says it is something else', () => {
    expect(made({ type: 'model' })).toEqual(PLAIN_MODEL);
    // Files from before files said what they are.
    expect(made({ type: null })).toEqual(PLAIN_MODEL);
    for (const type of ['adapter', 'mmproj', 'imatrix', 'vocab', 'Model', 'model ', '']) {
      expect(made({ type }), JSON.stringify(type)).toBe('not-chat');
    }
    // Something that is no text says nothing Oriel can go by.
    expect(made({ type: null, more: [['general.type', uint32(1)]] })).toBe('unknown');
    expect(made({ type: null, more: [['general.type', texts(['model'])]] })).toBe('unknown');
    expect(made({ type: null, more: [['general.type', text(new Uint8Array([0x6d, 0xff]))]] })).toBe(
      'unknown',
    );
    // An adapter that calls itself a model is told by its keys.
    expect(made({ more: [['adapter.type', text('lora')]] })).toBe('not-chat');
    expect(made({ more: [['adapter.lora.alpha', { type: 'float32', value: 16 }]] })).toBe(
      'not-chat',
    );
  });

  it('takes the architectures that were tried with this engine, each a name the engine’s library has', async () => {
    const library: Readonly<Record<string, unknown>> = await import('node-llama-cpp');
    const theirs = Object.values(
      library['GgufArchitectureType'] as Readonly<Record<string, string>>,
    );
    expect(theirs.length).toBeGreaterThan(100);
    expect([...ARCHITECTURES]).toEqual(['gemma4', 'llama', 'qwen35']);
    for (const architecture of ARCHITECTURES) {
      expect(theirs, architecture).toContain(architecture);
      expect(made({ architecture }), architecture).toEqual({ ...PLAIN_MODEL, architecture });
    }
    // Kinds of model to talk with that nobody has tried here, and names that are nobody's.
    for (const architecture of [
      'gemma3',
      'gemma4-assistant',
      'qwen3',
      'qwen35moe',
      'llama4',
      'mistral3',
      'phi3',
      'Llama',
      'constructor',
    ]) {
      expect(made({ architecture }), architecture).toBe('unknown');
    }
    // Names that are near one of them. No key can be made of such a name, so the file says nothing more.
    for (const architecture of [
      'llama ',
      ' llama',
      '\ufeffllama',
      'llama\u0000',
      '',
      '(unknown)',
    ]) {
      expect(made({ architecture, contextLength: null }), JSON.stringify(architecture)).toBe(
        'unknown',
      );
    }
    expect(made({ architecture: null })).toBe('unknown');
    expect(made({ architecture: null, more: [['general.architecture', uint32(1)]] })).toBe(
      'unknown',
    );
  });

  it('says of a file for comparing texts, for pictures or for speech that it is no model to talk with', () => {
    for (const architecture of [
      'bert',
      'modern-bert',
      'nomic-bert',
      'nomic-bert-moe',
      'neo-bert',
      'jina-bert-v2',
      'jina-bert-v3',
      'eurobert',
      'gemma-embedding',
      't5encoder',
      'clip',
      'wavtokenizer-dec',
      'parakeet',
      'controlvector',
    ]) {
      expect(made({ architecture }), architecture).toBe('not-chat');
    }
    // A vocabulary by itself: a header that says it is a model, and no weights after it.
    expect(made({ tensors: [] })).toBe('not-chat');
    // A model that makes one answer of many tokens compares texts. −1 and 0 say that a model does not.
    const pooled = (value: GgufValue): Short => made({ more: [['llama.pooling_type', value]] });
    for (const pooling of [1, 2, 3, 4, 100]) {
      expect(pooled(uint32(pooling)), String(pooling)).toBe('not-chat');
    }
    expect(pooled(uint32(0))).toEqual(PLAIN_MODEL);
    expect(pooled({ type: 'int32', value: -1 })).toEqual(PLAIN_MODEL);
    // What another kind of model would go by is not this one's.
    expect(made({ more: [['bert.pooling_type', uint32(1)]] })).toEqual(PLAIN_MODEL);
  });

  it('takes the kinds of vocabulary that the markers were tried with', () => {
    expect([...TOKENIZERS]).toEqual(['gemma4', 'gpt2', 'llama']);
    for (const tokenizer of TOKENIZERS) {
      expect(made({ tokenizer }), tokenizer).toEqual(PLAIN_MODEL);
      expect(made({ ...CHATML, tokenizer }), tokenizer).toEqual(CHATML_MODEL);
    }
    for (const tokenizer of [
      'bert',
      't5',
      'rwkv',
      'ugm',
      'plamo2',
      'none',
      'no_vocab',
      'LLAMA',
      '',
    ]) {
      expect(made({ tokenizer }), JSON.stringify(tokenizer)).toBe('unknown');
    }
    expect(made({ tokenizer: null })).toBe('unknown');
    expect(made({ tokenizer: null, more: [['tokenizer.ggml.model', uint32(1)]] })).toBe('unknown');
  });

  it('lets a conversation be as long as the model was made for, up to what a model of the catalogue gets', () => {
    expect(ADDED_CONTEXT_TOKENS).toBe(8192);
    expect(CATALOGUE.map((model) => model.contextTokens)).toEqual(
      CATALOGUE.map(() => ADDED_CONTEXT_TOKENS),
    );
    const lasting = (contextLength: number): Short => made({ contextLength });
    expect(lasting(131_072)).toEqual({ ...PLAIN_MODEL, contextTokens: 8192 });
    expect(lasting(8193)).toEqual({ ...PLAIN_MODEL, contextTokens: 8192 });
    expect(lasting(8192)).toEqual({ ...PLAIN_MODEL, contextTokens: 8192 });
    expect(lasting(8191)).toEqual({ ...PLAIN_MODEL, contextTokens: 8191 });
    expect(lasting(2048)).toEqual({ ...PLAIN_MODEL, contextTokens: 2048 });
    // The host keeps a part of every conversation for the answer: a model made for little more could be
    // asked nothing.
    expect(LEAST_CONTEXT_TOKENS).toBe(2048);
    expect(LEAST_CONTEXT_TOKENS).toBeGreaterThanOrEqual(2 * ANSWER_RESERVE);
    for (const contextLength of [2047, 1024, 1, 0]) {
      expect(lasting(contextLength), String(contextLength)).toBe('unknown');
    }
    // Written as another kind of number.
    const written = (value: GgufValue): Short =>
      made({ contextLength: null, more: [['llama.context_length', value]] });
    expect(written({ type: 'uint64', value: 2 ** 40 })).toEqual({
      ...PLAIN_MODEL,
      contextTokens: 8192,
    });
    expect(written({ type: 'int32', value: 4096 })).toEqual(PLAIN_MODEL);
    expect(written({ type: 'int32', value: -4096 })).toBe('unknown');
    expect(written({ type: 'uint64', value: 2n ** 63n })).toBe('unknown');
    expect(written({ type: 'float32', value: 4096 })).toBe('unknown');
    expect(written({ type: 'float64', value: 4096 })).toBe('unknown');
    expect(written({ type: 'bool', value: true })).toBe('unknown');
    expect(written(text('4096'))).toBe('unknown');
    expect(written(int32s([4096]))).toBe('unknown');
    // Missing, or said for another kind of model than the file is.
    expect(made({ contextLength: null })).toBe('unknown');
    expect(made({ contextLength: null, more: [['qwen35.context_length', uint32(4096)]] })).toBe(
      'unknown',
    );
  });

  describe('by its template', () => {
    it('takes a file without one as a model that was taught no turns', () => {
      expect(made({ template: null })).toEqual(PLAIN_MODEL);
      expect(made({ template: '' })).toEqual(PLAIN_MODEL);
      // Its vocabulary may have what it likes: nothing is a marker to such a model.
      expect(made({ vocabulary: CHATML_VOCABULARY })).toEqual(PLAIN_MODEL);
      expect(made({ vocabulary: andTokens(['<|im_start|>', TOKEN.normal]) })).toEqual(PLAIN_MODEL);
    });

    it('tells the way a model was taught by the mark that way leaves in a template', () => {
      expect(made(CHATML)).toEqual(CHATML_MODEL);
      expect(made(GEMMA)).toEqual({ ...PLAIN_MODEL, format: 'gemma4' });
      // The mark alone tells: nothing of a template is run, so it need not be a program at all.
      expect(made({ ...CHATML, template: '<|im_start|>' })).toEqual(CHATML_MODEL);
      expect(
        made({ ...CHATML, template: '{% for x in range(10 ** 12) %}<|im_start|>{% endfor %}' }),
      ).toEqual(CHATML_MODEL);
      expect(made({ ...GEMMA, template: 'x'.repeat(100_000) + '<|turn>' })).toEqual({
        ...PLAIN_MODEL,
        format: 'gemma4',
      });
    });

    it('does not know a way of writing turns that the engine has no writer for', () => {
      const everything = andTokens(
        ['<|im_start|>', TOKEN.control],
        ['<|im_end|>', TOKEN.control],
        ['<|turn>', TOKEN.control],
        ['<turn|>', TOKEN.control],
        ['<start_of_turn>', TOKEN.control],
        ['<end_of_turn>', TOKEN.control],
        ['<|start_header_id|>', TOKEN.control],
        ['<|eot_id|>', TOKEN.control],
        ['[INST]', TOKEN.control],
        ['[/INST]', TOKEN.control],
      );
      const taught = (template: string): Short => made({ template, vocabulary: everything });
      expect(taught(CHATML_TEMPLATE)).toEqual(CHATML_MODEL);
      // Gemma 2 and 3, Llama 3, Mistral.
      for (const template of [
        "{{ '<start_of_turn>' + message.role + '\\n' + message.content + '<end_of_turn>\\n' }}",
        "{{ '<|start_header_id|>' + message.role + '<|end_header_id|>\\n\\n' + message.content + '<|eot_id|>' }}",
        "{{ '[INST] ' + message.content + ' [/INST]' }}",
      ]) {
        expect(taught(template), template).toBe('unknown');
      }
      // A way of nobody's, and a text that is no template.
      expect(taught('{{ message.role }}: {{ message.content }}')).toBe('unknown');
      expect(taught('Human: … Assistant:')).toBe('unknown');
      expect(taught(' ')).toBe('unknown');
      // A mark written another way is another text.
      expect(taught(CHATML_TEMPLATE.replaceAll('<|im_start|>', '<|IM_START|>'))).toBe('unknown');
      expect(taught(CHATML_TEMPLATE.replaceAll('<|im_start|>', '<|im_start |>'))).toBe('unknown');
    });

    it('does not guess between two ways', () => {
      const both = andTokens(
        ['<|im_start|>', TOKEN.control],
        ['<|im_end|>', TOKEN.control],
        ['<|turn>', TOKEN.control],
        ['<turn|>', TOKEN.control],
      );
      expect(made({ template: CHATML_TEMPLATE, vocabulary: both })).toEqual(CHATML_MODEL);
      for (const template of [
        CHATML_TEMPLATE + GEMMA_TEMPLATE,
        `${CHATML_TEMPLATE}{# not [INST] #}`,
        `${GEMMA_TEMPLATE}{# once <start_of_turn> #}`,
        `<|start_header_id|>${CHATML_TEMPLATE}`,
      ]) {
        expect(made({ template, vocabulary: both }), template.slice(-30)).toBe('unknown');
      }
    });

    it('goes by the file’s own template alone', () => {
      const named: NonNullable<GgufSpec['entries']> = [
        ['tokenizer.chat_template.tool_use', text(CHATML_TEMPLATE)],
      ];
      // Beside the file's own, a template under a name of its own is not looked at.
      expect(made({ ...CHATML, more: named })).toEqual(CHATML_MODEL);
      expect(
        made({ ...CHATML, more: [['tokenizer.chat_template.rag', text(GEMMA_TEMPLATE)]] }),
      ).toEqual(CHATML_MODEL);
      // By itself it does not make the file one without a template: it was taught turns, and which ones the
      // engine would write is not said.
      expect(made({ vocabulary: CHATML_VOCABULARY, more: named })).toBe('unknown');
      expect(made({ template: '', vocabulary: CHATML_VOCABULARY, more: named })).toBe('unknown');
      // A list of the templates' names is no template either.
      expect(made({ more: [['tokenizer.chat_templates', texts(['tool_use'])]] })).toEqual(
        PLAIN_MODEL,
      );
    });

    it('does not know a template that is no text', () => {
      const instead = (value: GgufValue): Short =>
        made({ vocabulary: CHATML_VOCABULARY, more: [['tokenizer.chat_template', value]] });
      expect(instead(text(CHATML_TEMPLATE))).toEqual(CHATML_MODEL);
      expect(instead(uint32(1))).toBe('unknown');
      expect(instead(texts([CHATML_TEMPLATE]))).toBe('unknown');
      expect(instead({ type: 'bool', value: false })).toBe('unknown');
      // Bytes that are no text, with the mark among them.
      const broken = joined([new TextEncoder().encode('<|im_start|>'), new Uint8Array([0xff])]);
      expect(instead(text(broken))).toBe('unknown');
    });
  });

  describe('by its markers', () => {
    /** A ChatML model with this vocabulary. */
    const spoken = (...tokens: Vocabulary): Short =>
      made({ template: CHATML_TEMPLATE, vocabulary: andTokens(...tokens) });

    it('has a row of markers for every way of writing turns, and none for the plain one', () => {
      expect(Object.keys(TURN_MARKERS).sort()).toEqual([...CHAT_FORMATS].sort());
      expect(TURN_MARKERS.plain).toEqual([]);
      for (const format of CHAT_FORMATS.filter((each) => each !== 'plain')) {
        const markers: readonly string[] = TURN_MARKERS[format];
        expect(markers.length, format).toBeGreaterThan(0);
        expect(new Set(markers).size, format).toBe(markers.length);
        for (const marker of markers) {
          expect(marker.length, marker).toBeGreaterThan(2);
        }
      }
    });

    it('takes a model whose every marker is a control token of its vocabulary', () => {
      expect(spoken(['<|im_start|>', TOKEN.control], ['<|im_end|>', TOKEN.control])).toEqual(
        CHATML_MODEL,
      );
      // Wherever they are among the tokens.
      expect(
        made({
          template: CHATML_TEMPLATE,
          vocabulary: [
            ['<|im_end|>', TOKEN.control],
            ...PLAIN_VOCABULARY,
            ['<|im_start|>', TOKEN.control],
          ],
        }),
      ).toEqual(CHATML_MODEL);
    });

    it('takes none with a marker that plain text can come out as', () => {
      for (const [name, kind] of Object.entries(TOKEN)) {
        if (kind === TOKEN.control) {
          continue;
        }
        expect(spoken(['<|im_start|>', kind], ['<|im_end|>', TOKEN.control]), `${name} first`).toBe(
          'unknown',
        );
        expect(spoken(['<|im_start|>', TOKEN.control], ['<|im_end|>', kind]), `${name} last`).toBe(
          'unknown',
        );
      }
      // Types that no vocabulary should have.
      for (const kind of [0, -1, 7, 259, 2 ** 31 - 1]) {
        expect(spoken(['<|im_start|>', kind], ['<|im_end|>', TOKEN.control]), String(kind)).toBe(
          'unknown',
        );
      }
    });

    it('takes none with a marker that is missing, or there twice', () => {
      expect(spoken()).toBe('unknown');
      expect(spoken(['<|im_start|>', TOKEN.control])).toBe('unknown');
      expect(spoken(['<|im_end|>', TOKEN.control])).toBe('unknown');
      const gemma = (...tokens: Vocabulary): Short =>
        made({ template: GEMMA_TEMPLATE, vocabulary: andTokens(...tokens) });
      expect(gemma(['<|turn>', TOKEN.control])).toBe('unknown');
      expect(gemma(['<turn|>', TOKEN.control])).toBe('unknown');
      expect(gemma(['<|turn>', TOKEN.control], ['<turn|>', TOKEN.normal])).toBe('unknown');
      expect(gemma(['<|turn>', TOKEN.userDefined], ['<turn|>', TOKEN.control])).toBe('unknown');
      // Gemma's markers are not ChatML's.
      expect(made({ template: CHATML_TEMPLATE, vocabulary: GEMMA_VOCABULARY })).toBe('unknown');
      expect(made({ template: GEMMA_TEMPLATE, vocabulary: CHATML_VOCABULARY })).toBe('unknown');
      // Twice: nobody here can say which of the two the engine would take.
      expect(
        spoken(
          ['<|im_start|>', TOKEN.control],
          ['<|im_end|>', TOKEN.control],
          ['<|im_start|>', TOKEN.control],
        ),
      ).toBe('unknown');
      expect(
        spoken(
          ['<|im_start|>', TOKEN.normal],
          ['<|im_end|>', TOKEN.control],
          ['<|im_start|>', TOKEN.control],
        ),
      ).toBe('unknown');
    });

    it('takes a token for a marker only when it is the marker, to the byte', () => {
      // Tokens that have a marker in them, or are a part of one, are not it.
      const others: Vocabulary = [
        ['<|im_start|>user', TOKEN.normal],
        [' <|im_start|>', TOKEN.normal],
        ['<|im_start|', TOKEN.normal],
        ['|im_start|>', TOKEN.normal],
        ['<|IM_START|>', TOKEN.normal],
        ['<|im_end|>\n', TOKEN.normal],
        ['', TOKEN.normal],
      ];
      expect(spoken(...others)).toBe('unknown');
      expect(
        spoken(...others, ['<|im_start|>', TOKEN.control], ['<|im_end|>', TOKEN.control]),
      ).toEqual(CHATML_MODEL);
      // And being a control token does not make another token the marker.
      expect(spoken(['<|im_start|>user', TOKEN.control], ['<|im_end|>', TOKEN.control])).toBe(
        'unknown',
      );
    });

    it('reads a token as the engine does, up to its first NUL byte, so a twin after it is the marker twice', () => {
      const markers: Vocabulary = [
        ['<|im_start|>', TOKEN.control],
        ['<|im_end|>', TOKEN.control],
      ];
      for (const [name, kind] of Object.entries({
        normal: TOKEN.normal,
        userDefined: TOKEN.userDefined,
      })) {
        expect(spoken(...markers, ['<|im_start|>\0user', kind]), `${name} after`).toBe('unknown');
        expect(spoken(['<|im_end|>\0', kind], ...markers), `${name} before`).toBe('unknown');
      }
      // A NUL anywhere else leaves a token another token.
      expect(
        spoken(...markers, ['<|im_start|\0>', TOKEN.normal], ['\0<|im_end|>', TOKEN.normal]),
      ).toEqual(CHATML_MODEL);
      expect(spoken(...markers)).toEqual(CHATML_MODEL);
    });

    it('goes by a vocabulary only when it is a list of texts with a type for each', () => {
      /** A ChatML model whose vocabulary is written as these two entries say, or not at all. */
      const listed = (tokens: GgufValue | null, types: GgufValue | null, template = true): Short =>
        judged(
          ggufFile({
            entries: [
              ['general.architecture', text('llama')],
              ['llama.context_length', uint32(4096)],
              ['tokenizer.ggml.model', text('llama')],
              ...(tokens === null ? [] : [['tokenizer.ggml.tokens', tokens] as const]),
              ...(types === null ? [] : [['tokenizer.ggml.token_type', types] as const]),
              ...(template ? [['tokenizer.chat_template', text(CHATML_TEMPLATE)] as const] : []),
            ],
            tensors: [{ name: 'token_embd.weight', dimensions: [32], type: 0 }],
          }),
        );
      const tokens = texts(['a', '<|im_start|>', '<|im_end|>']);
      const types = [TOKEN.normal, TOKEN.control, TOKEN.control];
      expect(listed(tokens, int32s(types))).toEqual(CHATML_MODEL);
      // Some writers make the types unsigned.
      expect(listed(tokens, { type: 'array', of: 'uint32', values: types })).toEqual(CHATML_MODEL);

      expect(listed(tokens, null)).toBe('unknown');
      expect(listed(null, int32s(types))).toBe('unknown');
      expect(listed(null, null)).toBe('unknown');
      // A type too few, and one too many.
      expect(listed(tokens, int32s(types.slice(0, 2)))).toBe('unknown');
      expect(listed(tokens, int32s([...types, TOKEN.control]))).toBe('unknown');
      expect(listed(tokens, int32s([]))).toBe('unknown');
      // Lists of something else, and no lists.
      expect(listed(tokens, { type: 'array', of: 'uint8', values: types })).toBe('unknown');
      expect(listed(tokens, { type: 'array', of: 'int64', values: types })).toBe('unknown');
      expect(listed(tokens, texts(['1', '3', '3']))).toBe('unknown');
      expect(listed(tokens, uint32(3))).toBe('unknown');
      expect(listed(int32s([1, 2, 3]), int32s(types))).toBe('unknown');
      expect(listed(text('<|im_start|><|im_end|>'), int32s(types))).toBe('unknown');
      // A model that was taught no turns has no marker to look for, whatever its vocabulary is.
      expect(listed(null, null, false)).toEqual(PLAIN_MODEL);
      expect(listed(tokens, null, false)).toEqual(PLAIN_MODEL);
    });
  });

  it('takes a file of up to six tenths of the computer’s memory', () => {
    expect(MEMORY_TENTHS).toBe(6);
    const file = modelFile(CHATML);
    const sized = (fileBytes: number, memoryBytes: number): Short =>
      short(judgeModelFile(file, fileBytes, memoryBytes));
    expect(sized(6 * GIB, 10 * GIB)).toEqual(CHATML_MODEL);
    expect(sized(6 * GIB + 1, 10 * GIB)).toBe('too-large');
    expect(sized(6 * GIB, 10 * GIB - 1)).toBe('too-large');
    // The Heretic build of Gemma 4 E4B, on a computer that reports 8 GiB and on one that reports 16.
    expect(sized(5_154_939_200, 8 * GIB)).toBe('too-large');
    expect(sized(5_154_939_200, 16 * GIB)).toEqual(CHATML_MODEL);
    // A memory that is no size has room for nothing.
    for (const memory of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(sized(file.byteLength, memory), String(memory)).toBe('too-large');
    }
    expect(sized(file.byteLength, file.byteLength * 2)).toEqual(CHATML_MODEL);
  });

  it('gives the first reason of several, and the computer’s memory last', () => {
    const parts: NonNullable<GgufSpec['entries']> = [['split.count', { type: 'uint16', value: 2 }]];
    const pooled: NonNullable<GgufSpec['entries']> = [['llama.pooling_type', uint32(1)]];
    // Each line has the fault of its own and every fault of the lines below it.
    const rest = { tokenizer: 'bert', contextLength: 100, template: '[INST]' } as const;
    expect(
      made({ ...rest, more: parts, type: 'adapter', architecture: 'bert', tensors: [] }, 1),
    ).toBe('split');
    expect(made({ ...rest, type: 'adapter', architecture: 'nobody' }, 1)).toBe('not-chat');
    expect(made({ ...rest, architecture: 'bert', tokenizer: 'bert' }, 1)).toBe('not-chat');
    // A kind nobody knows is not looked at further: whether it has weights says nothing then.
    expect(made({ ...rest, architecture: 'nobody', tensors: [] }, 1)).toBe('unknown');
    expect(made({ ...rest, tensors: [] }, 1)).toBe('not-chat');
    expect(made({ ...rest, more: pooled }, 1)).toBe('not-chat');
    expect(made({ ...rest }, 1)).toBe('unknown');
    expect(made({ contextLength: 100, template: '[INST]' }, 1)).toBe('unknown');
    expect(made({ template: '[INST]' }, 1)).toBe('unknown');
    expect(made({ template: CHATML_TEMPLATE }, 1)).toBe('unknown');
    // Only a file that is a model in everything else is told that it is too large.
    expect(made(CHATML, 1)).toBe('too-large');
    expect(made({}, 1)).toBe('too-large');
  });

  it('answers every broken copy of a model file with one of its answers', () => {
    const stories = readFileSync(STORIES);
    const storiesHeader = readGgufHeader(stories, stories.byteLength);
    const originals = [
      modelFile(CHATML),
      modelFile({ ...GEMMA, architecture: 'gemma4', tokenizer: 'gemma4' }),
      // The real file's header and a little of its weights, read as the beginning of the whole file.
      stories.subarray(0, (storiesHeader.ok ? storiesHeader.header.headerEnd : 0) + 64),
    ];
    const next = seededRandom(20261209);
    const reasons = ['not-a-model', 'split', 'not-chat', 'unknown', 'too-large'];
    const seen = new Set<string>();
    for (const original of originals) {
      const whole = original === originals[2] ? stories.byteLength : original.byteLength;
      const kinds = new Set<string>();
      for (let round = 0; round < 1500; round += 1) {
        const copy = original.slice();
        const changes = 1 + Math.floor(next() * 3);
        for (let change = 0; change < changes; change += 1) {
          copy[Math.floor(next() * copy.byteLength)] = Math.floor(next() * 256);
        }
        const verdict = judgeModelFile(copy, whole, MEMORY);
        seen.add(verdict.kind);
        kinds.add(verdict.kind);
        if (verdict.kind === 'model') {
          expect(ARCHITECTURES).toContain(verdict.facts.architecture);
          expect(CHAT_FORMATS).toContain(verdict.facts.format);
          expect(verdict.facts.contextTokens).toBeGreaterThanOrEqual(LEAST_CONTEXT_TOKENS);
          expect(verdict.facts.contextTokens).toBeLessThanOrEqual(ADDED_CONTEXT_TOKENS);
        } else if (verdict.kind === 'refused') {
          expect(reasons).toContain(verdict.reason);
        } else {
          expect(verdict).toEqual({ kind: 'more' });
        }
      }
      // More is asked only of a file that has more than was given.
      expect(kinds.has('more'), String(whole)).toBe(original.byteLength < whole);
    }
    // Some changes touch nothing that matters, most break something, and some make a header say that it
    // goes on.
    expect([...seen].sort()).toEqual(['model', 'more', 'refused']);
  });
});
