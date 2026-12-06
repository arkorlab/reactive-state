import {
  type Node,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isReturnStatement,
  isSetAccessorDeclaration,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { memberEntries } from '../src/compiler/class-member-entries.ts';
import { factoryAnswerSources, factorySelections } from '../src/compiler/factory-answer-sources.ts';
import { constructorOf, copiedOntoThis, instanceFields } from '../src/compiler/instance-fields.ts';
import { looseThis } from '../src/compiler/instance-this-reads.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import {
  prototypeChoices,
  prototypeSetterChoices,
} from '../src/compiler/write-instance-prototype-entries.ts';

describe('a class’s known member keys', () => {
  it('normalizes an ordinary and a computed numeric spelling', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', 'class Card { 0x1() {} [2]() {} }');
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const methods = new Map<string, Node | readonly Node[]>();

    memberEntries(node, methods, { fields: false, statics: false });

    expect([...methods.keys()]).toStrictEqual(['1', '2']);
  });
});

describe('computed prototype accessor alternatives', () => {
  it.each([
    {
      members: 'run() {} get [key]() { return callback; }',
      setter: false,
      expected: [['run'], []],
    },
    { members: 'get [key]() { return callback; } run() {}', setter: false, expected: [['run']] },
    { members: 'get [key]() { return callback; }', setter: true, expected: [undefined, []] },
    { members: 'set run(v) {} get [key]() { return v; }', setter: true, expected: [['run']] },
    { members: 'get [key]() { return v; } set run(v) {}', setter: true, expected: [['run']] },
    {
      members: 'get [key]() { return v; } set [chosen](v) {}',
      setter: true,
      expected: [undefined, [], ['[chosen]']],
    },
  ])('selects run in $members', ({ members, setter, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'prototypes.ts', `class Box { ${members} }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const choices = setter ? prototypeSetterChoices(node, 'run') : prototypeChoices(node, 'run');
    const names = choices.map((choice) => {
      return choice?.map((member) => {
        assert(isMethodDeclaration(member) || isSetAccessorDeclaration(member));
        return member.name.getText();
      });
    });

    expect(names).toStrictEqual(expected);
  });

  it('selects named public setters on a lexical base for an unknown super key', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'super-setter.ts',
      `
      class Base { set item(v) { this.saved = v; } set #secret(v) { this.secret = v; } }
      class Box extends Base { set other(v) { this.own = v; }
        constructor(key, value) { super(); super[key] = value; }
      }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));
    const fields = instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]);

    expect(fields).toContainEqual(['saved', 'value']);
    expect(fields).toContainEqual([undefined, 'value']);
    expect(fields).not.toContainEqual(['own', 'value']);
    expect(fields).not.toContainEqual(['secret', 'value']);
  });
});

describe('a constructor’s assigned fields', () => {
  it('indexes repeated initializer lookups without rescanning unrelated fields', () => {
    using api = openTypeScript();
    const count = 40;
    const declarations = Array.from(
      { length: count },
      (_, index) => `field${index} = this.make();`,
    );
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        make() { this.item = original; return 1; }
        ${declarations.join(' ')}
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const fieldReads = { count: 0 };
    for (const member of node.members) {
      if (!isPropertyDeclaration(member)) continue;
      const name = member.name;
      Object.defineProperty(member, 'name', {
        get() {
          fieldReads.count += 1;
          return name;
        },
      });
    }

    const fields = instanceFields(node);

    expect(fields?.filter(({ value }) => value.getText() === 'original')).toHaveLength(count);
    expect(fieldReads.count).toBeLessThan(count * 8);
  });

  it('records writes done by a helper called from an instance initializer', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        ready = (this.initialize(), true);
        initialize() { this.item = original; }
        constructor() { this.last = 'body'; }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(
      instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]),
    ).toStrictEqual([
      ['item', 'original'],
      ['ready', '(this.initialize(), true)'],
      ['last', "'body'"],
    ]);
  });

  it.each([
    {
      scenario: 'an explicit constructor call',
      source: `class Parent { initialize() { this.item = original; } }
        class Child extends Parent { constructor() { super(); super.initialize(); } }`,
      values: ['original'],
    },
    {
      scenario: 'a computed name with an own override',
      source: `class Parent { initialize(value) { this.item = value; } }
        class Child extends Parent {
          initialize = () => { this.item = separate; };
          constructor() { super(); super['initialize'](original); }
        }`,
      values: ['original'],
    },
    {
      scenario: 'a field arrow with its lexical super',
      source: `class Parent { initialize() { this.item = original; } }
        class Child extends Parent { ready = (() => super.initialize())(); }`,
      values: ['original'],
    },
    {
      scenario: 'an inherited home with the actual receiver',
      source: `class Grandparent { initialize() { this.write(); } }
        class Parent extends Grandparent {
          start() { super.initialize(); }
          initialize() { this.item = unrelated; }
          write() { this.item = separate; }
        }
        class Child extends Parent {
          constructor() { super(); super.start(); }
          write() { this.item = original; }
        }`,
      values: ['original'],
    },
    {
      scenario: 'a non-callable prototype shadow',
      source: `class Grandparent { initialize() { this.item = unrelated; } }
        class Parent extends Grandparent { set initialize(value) {} }
        class Child extends Parent {
          constructor() { super(); super.initialize?.(); }
          initialize() { this.item = separate; }
        }`,
      values: [],
    },
  ])('uses the lexical super prototype for $scenario', ({ source, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', source);
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));

    const fields = instanceFields(node)?.filter(({ keys }) => keys[0] === 'item');

    expect(fields?.map(({ value }) => value.getText())).toStrictEqual(values);
  });

  it.each([
    { body: 'if (flag) { await 0; this.item = original; }', values: [] },
    {
      body: 'if (flag) { this.item = before; await 0; this.item = late; } this.tail = possible;',
      values: ['before', 'possible'],
    },
    {
      body: 'if (flag) { await 0; } else { await 1; } this.item = late;',
      values: [],
    },
    {
      body: 'if (false) { await 0; } this.item = original;',
      values: ['original'],
    },
    {
      body: 'if (flag) { return; } else { await 0; } this.item = late;',
      values: [],
    },
    {
      body: 'if (await (this.condition = evaluated, 0)) this.item = later; this.tail = later;',
      values: ['evaluated'],
    },
    {
      body: '{ this.item = before; await 0; this.item = later; } this.tail = later;',
      values: ['before'],
    },
  ])('reads the synchronous branches in $body', ({ body, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        constructor() { this.initialize(); }
        async initialize() { ${body} }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual(values);
  });

  it('keeps the synchronous writes in an async constructor helper', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        constructor() {
          this.initialize();
          this.label = 'body';
        }
        async initialize() {
          this.before = original;
          await (this.operand = evaluated, 0);
          this.after = later;
        }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      'original',
      'evaluated',
      "'body'",
    ]);
  });

  it('follows the selected own helper between the constructor’s assignments', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        constructor() {
          this.label = 'start';
          this.initialize(this.value = 'argument');
          this.label = 'end';
        }
        initialize(_value) { this.label = original; }
        unused() { this.label = separate; }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'start'",
      "'argument'",
      'original',
      "'end'",
    ]);
  });

  it.each([
    {
      statement: "Object.defineProperty(this, 'item', { value: original });",
      expected: [[['item'], 'original']],
    },
    {
      statement: `const self = this;
        const descriptor = { value: original, enumerable: true };
        Reflect.defineProperty.call(Reflect, self.record, 2, descriptor);`,
      expected: [[['record', '2'], 'original']],
    },
    {
      statement: `Object.defineProperties(this, {
        item: { value: original }, other: { value: separate },
      });`,
      expected: [
        [['item'], 'original'],
        [['other'], 'separate'],
      ],
    },
    {
      statement: `const overrides: PropertyDescriptorMap = { item: { value: replacement } };
        Object.defineProperties(this, { item: { value: discarded }, ...overrides });`,
      expected: [[['item'], 'replacement']],
    },
    {
      statement: `Object.defineProperties(this, {
        ...{ item: { value: discarded } }, item: { value: replacement },
      });`,
      expected: [[['item'], 'replacement']],
    },
    {
      statement: `Object.defineProperties(this, {
        item: { value: discarded }, item: { value: replacement },
      });`,
      expected: [[['item'], 'replacement']],
    },
    {
      statement: `Object.defineProperties(this, {
        item: { value: original }, ...unread, [selected]: { value: separate },
      });`,
      expected: [
        [['item'], 'original'],
        [[undefined], 'unread'],
        [[undefined], 'separate'],
      ],
    },
    {
      statement: `const overrides = { item: { value: alternative } };
        if (flag) delete overrides.item;
        Object.defineProperties(this, { item: { value: original }, ...overrides });`,
      expected: [
        [['item'], 'original'],
        [[undefined], 'alternative'],
      ],
    },
    {
      statement: `Object.defineProperties(this, {
        item: { value: original }, ...{ other: { value: separate } },
      });`,
      expected: [
        [['item'], 'original'],
        [['other'], 'separate'],
      ],
    },
    {
      statement: 'Object.defineProperty(this, selected, descriptor);',
      expected: [[[undefined], 'descriptor']],
    },
    {
      statement: `Object.defineProperties(this, {
        __proto__: { value: unrelated }, ['__proto__']: { value: original },
      });`,
      expected: [[['__proto__'], 'original']],
    },
    {
      statement: "Object.defineProperty(this, 'item', { enumerable: unrelated });",
      expected: [],
    },
    {
      statement: `const Object = { defineProperty() {} };
        Object.defineProperty(this, 'item', { value: unrelated });`,
      expected: [],
    },
    {
      statement: "Object.defineProperty(elsewhere, 'item', { value: unrelated });",
      expected: [],
    },
  ])('selects an installed instance value from $statement', ({ statement, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', `class Shape { constructor() { ${statement} } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ keys, value }) => [keys, value.getText()])).toStrictEqual(
      expected,
    );
  });

  it('records possible receiver writes in constructor defaults before the body', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'class.ts',
      `class Shape {
        initial = 'field';
        constructor(first = (this.label = saved), { value = (this.proof = nested) } = {}) {
          this.last = 'body';
        }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(
      instanceFields(node)?.map(({ keys, value, fromDefault }) => {
        const initializer = fromDefault?.getText();
        return [keys[0], value.getText(), initializer];
      }),
    ).toStrictEqual([
      ['initial', "'field'", undefined],
      ['label', 'saved', '(this.label = saved)'],
      ['proof', 'nested', '(this.proof = nested)'],
      ['last', "'body'", undefined],
    ]);
  });

  it.each([
    {
      statement: '[this.label, this.title] = [original, title]',
      fields: [
        ['label', 'original'],
        ['title', 'title'],
      ],
    },
    {
      statement:
        '({ outer: [this.label], other: ignored } = { outer: [original], other: separate })',
      fields: [['label', 'original']],
    },
    {
      statement: '[this.label = fallback] = []',
      fields: [['label', 'fallback']],
    },
    {
      statement: '[this.label = fallback] = [123]',
      fields: [['label', '123']],
    },
    {
      statement: '[[this.label] = [fallback]] = [[123]]',
      fields: [['label', '123']],
    },
    {
      statement: '[[this.label] = [fallback]] = []',
      fields: [['label', 'fallback']],
    },
    {
      statement: '({ [name]: this.label } = payload)',
      fields: [['label', 'payload']],
    },
    {
      statement: '({ listed: ignored, ...this.label } = payload)',
      fields: [['label', 'payload']],
    },
    {
      statement: 'for ([this.label = fallback] of [[]]) { this.end = last; }',
      fields: [
        ['label', 'fallback'],
        ['end', 'last'],
      ],
    },
    {
      statement: 'for ([this.label = fallback] of [[123]]) { this.end = last; }',
      fields: [
        ['label', '123'],
        ['end', 'last'],
      ],
    },
    {
      statement: 'for ([this.label = fallback] of [[], [123]]) {}',
      fields: [
        ['label', '123'],
        ['label', 'fallback'],
      ],
    },
    {
      statement: 'for ([this.label = fallback] of []) {}',
      fields: [],
    },
    {
      statement: 'for ([this[(this.label = head, "key")]] of []) { this.label = body; }',
      fields: [],
    },
    {
      statement: '(({ item = (this.label = fallback) }) => { this.end = done; })({})',
      fields: [
        ['label', 'fallback'],
        ['end', 'done'],
      ],
    },
    {
      statement: '(({ item = (this.label = fallback) }) => { this.end = done; })({ item: 123 })',
      fields: [['end', 'done']],
    },
    {
      statement: '(([item = (this.label = fallback)] = []) => {})()',
      fields: [['label', 'fallback']],
    },
    {
      statement: '((...[item = (this.label = fallback)]) => {})(123)',
      fields: [],
    },
    {
      statement: '(({ item = (this.label = fallback) }) => {})(...unknownArguments)',
      fields: [['label', 'fallback']],
    },
    {
      statement: '[, ...this.label] = [separate, original]',
      fields: [['label', 'original']],
    },
    {
      statement: '({ used: ignored, ...this.label } = { used: separate, retained: original })',
      fields: [['label', 'original']],
    },
    {
      statement:
        'const self = this; class Nested { [(self.label = original, "key")]() { self.label = deferred; } }',
      fields: [['label', 'original']],
    },
    {
      statement:
        'const self = this; class Nested extends (self.label = original, Base) { [(self.title = title, "field")] = (self.label = deferred); }',
      fields: [
        ['label', 'original'],
        ['title', 'title'],
      ],
    },
    {
      statement: 'const self = this; self.label = original',
      fields: [['label', 'original']],
    },
    {
      statement: 'const self = this; const alias = self; [alias.label] = [original]',
      fields: [['label', 'original']],
    },
    {
      statement: 'const self = this; Object.assign(self, { label: original })',
      fields: [[undefined, '{ label: original }']],
    },
    {
      statement: 'let self = this; self = draft; self.label = original',
      fields: [],
    },
    {
      statement:
        'const self = draft; { const self = this; self.label = original; } self.label = separate',
      fields: [['label', 'original']],
    },
    {
      statement: 'this.label = original',
      fields: [['label', 'original']],
    },
  ])('keeps fields from $statement', ({ statement, fields }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', `class Shape { constructor() { ${statement}; } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(
      instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]),
    ).toStrictEqual(fields);
  });

  it('records fields before parameter properties and constructor writes', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card {
        title = 'title';
        constructor(readonly value: string) { this.label = value; }
        label = 'initial';
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(
      instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]),
    ).toStrictEqual([
      ['title', "'title'"],
      ['label', "'initial'"],
      ['value', 'value'],
      ['label', 'value'],
    ]);
  });

  it('collects instance writes made while evaluating a field initializer', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `const ready = 'ready';
       class Card {
         label = 'draft';
         initialized = (this.label = ready, true);
         confirmed = (() => { this.label = 'confirmed'; return true; })();
         deferred = () => { this.label = 'later'; };
         static label = 'class';
         static status = (this.label = 'static', true);
         constructor(readonly labelSource: string) { this.label = labelSource; }
       }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));
    const fields = instanceFields(node);

    expect(fields?.map(({ keys, value }) => [keys[0], value.getText()])).toStrictEqual([
      ['label', "'draft'"],
      ['label', 'ready'],
      ['initialized', '(this.label = ready, true)'],
      ['label', "'confirmed'"],
      ['confirmed', "(() => { this.label = 'confirmed'; return true; })()"],
      ['deferred', "() => { this.label = 'later'; }"],
      ['labelSource', 'labelSource'],
      ['label', 'labelSource'],
    ]);
    expect(fields?.find(({ value }) => value.getText() === 'ready')?.owner).toBeUndefined();
  });

  it('keeps only possible branch writes during instance initialization', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `const preview = false;
       declare const visible: boolean;
       class Card {
         label = 'published';
         mode = preview ? (this.label = 'preview') : null;
         status = (this.label = 'checking', visible)
           ? (this.label = 'shown')
           : (this.label = 'hidden');
         constructor() { if (true) this.label = 'active'; else this.label = 'inactive'; }
       }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));
    const labels = instanceFields(node)?.filter(({ keys }) => keys[0] === 'label');

    expect(labels?.map(({ value }) => value.getText())).toStrictEqual([
      "'published'",
      "'checking'",
      "'shown'",
      "'hidden'",
      "'active'",
    ]);
  });

  it('keeps writes in source order and expands a known spread to copied objects', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card { constructor() { this.label = 'first'; Object.assign(this, ...[{ title: 'two' }]); this.label = 'last'; } }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'first'",
      "{ title: 'two' }",
      "'last'",
    ]);
  });

  it('keeps an unknown list as a possible copy source', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card { constructor(sources) { Object.assign(this, ...sources, { title: 'last' }); } }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const call = constructorOf(node)?.body?.statements[0];
    assert(call !== undefined && isExpressionStatement(call) && isCallExpression(call.expression));

    expect(copiedOntoThis(call.expression).map((value) => value.getText())).toStrictEqual([
      'sources',
      "{ title: 'last' }",
    ]);
    expect(instanceFields(node)?.map(({ keys, value }) => [keys, value.getText()])).toStrictEqual([
      [[], 'sources'],
      [[], "{ title: 'last' }"],
    ]);
  });

  it('reads an immediately called arrow after its arguments', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card {
        declare label: string;
        constructor() {
          this.label = 'before';
          ((_label: string) => {
            this.label = 'inside';
            Object.assign(this, { title: 'card' });
          })(this.label = 'argument');
          (() => this.label = 'expression')();
          this.label = 'after';
        }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'before'",
      "'argument'",
      "'inside'",
      "{ title: 'card' }",
      "'expression'",
      "'after'",
    ]);
  });

  it('reads possible arrow defaults after arguments and before the body', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `const present = 'provided';
       declare const maybe: string | undefined;
       class Card {
         label = 'initial';
         constructor() {
           ((_first = (this.label = 'first default'), _second = (this.label = 'second default')) => {
             this.label = 'body';
           })((this.label = 'argument', undefined));
           ((_first = (this.label = 'fixed default')) => { this.label = 'fixed body'; })(...[present] as const);
           ((_first = (this.label = 'maybe default')) => { this.label = 'maybe body'; })(maybe);
           const unused = (_first = (this.label = 'unused default')) => {};
         }
       }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'initial'",
      "'argument'",
      "'first default'",
      "'second default'",
      "'body'",
      "'fixed body'",
      "'maybe default'",
      "'maybe body'",
    ]);
  });

  it('distinguishes fixed and exposed spreads before a possible default', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card {
        label = 'initial';
        constructor(...extras: string[]) {
          ((_first = (this.label = 'skipped'), ..._rest: string[]) => {})
            (...['provided'] as const, ...extras);
          const exposed = ['provided'];
          exposed.length = 0;
          ((_first = (this.label = 'possible'), ..._rest: string[]) => {})(...exposed, ...extras);
        }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'initial'",
      "'possible'",
    ]);
  });

  it.each([
    {
      statement: "this.label = (() => { this.label = 'draft'; return 'published'; })();",
      outer: "(() => { this.label = 'draft'; return 'published'; })()",
    },
    {
      statement: "Object.assign(this, (this.label = 'draft', { label: 'published' }));",
      outer: "(this.label = 'draft', { label: 'published' })",
    },
    { statement: "this[(this.label = 'draft', 'label')] = 'published';", outer: "'published'" },
  ])('keeps an outer write after its operands in $statement', ({ statement, outer }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'fields.js', `class Card { constructor() { ${statement} } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'draft'",
      outer,
    ]);
  });

  it('keeps uncalled and async arrows and other receivers outside constructor fields', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card {
        declare label: string;
        constructor() {
          const later = () => { this.label = 'later'; };
          void (async () => { await Promise.resolve(); this.label = 'async'; })();
          (function (this: { label: string }) { this.label = 'other'; }).call({ label: 'value' });
          this.label = 'current';
        }
      }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual(["'current'"]);
  });

  it('keeps nested class heritage and keys on the outer receiver in runtime order', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.js',
      `class Base {}
       class Card {
        constructor() {
          this.label = 'before';
          class Nested extends (this.label = 'base', Base) {
            [this.label = 'key']() { this.label = 'method'; }
            title = (this.label = 'instance');
            static { this.label = 'class'; }
          }
          this.label = 'after';
        }
      }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'before'",
      "'base'",
      "'key'",
      "'after'",
    ]);
  });
});

describe('the lifetime of a method’s receiver', () => {
  it.each([
    { body: 'this.label;', escapes: false },
    { body: 'throw this;', escapes: true },
    { body: 'throw this.label;', escapes: true },
    { body: 'return class extends this.Base {};', escapes: true },
    { body: 'return class { method() { return keep(this.label); } };', escapes: false },
  ])('tracks the receiver in $body', ({ body, escapes }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'throw.ts', `class Card { render() { ${body} } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const method = node.members[0];
    assert(method !== undefined && isMethodDeclaration(method));

    expect(looseThis(method)).toBe(escapes);
  });
});

describe('a forwarded factory argument awaited after a selected member', () => {
  it.each([
    { written: 'source()', invoked: 'relay()', awaited: true },
    { written: 'value', invoked: 'relay(source().part)', awaited: false },
    { written: 'value', invoked: 'relay((await source()).part)', awaited: true },
  ])('keeps the source await for $written in $invoked', ({ written, invoked, awaited }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory.ts',
      [
        `function relay(value?: unknown) { return ${written}; }`,
        'function source() { return result(); }',
        'function result() { return { part: Promise.resolve("ready") }; }',
        `${invoked};`,
      ].join('\n'),
    );
    const [relay] = parsed.sourceFile.statements;
    const call = parsed.sourceFile.statements.at(-1);
    assert(relay !== undefined && isFunctionDeclaration(relay));
    assert(call !== undefined && isExpressionStatement(call) && isCallExpression(call.expression));
    const [answer] = answersOf(relay);
    assert(answer !== undefined);
    const calls = new Set<string>();

    factoryAnswerSources(
      { fn: relay, answer, call: call.expression, keys: [], awaitedAt: [0] },
      (candidate, waited) => {
        const name = isFunctionDeclaration(candidate) ? candidate.name?.text : undefined;
        if (name !== 'source' && name !== 'result') return [];
        calls.add(`${name}:${String(waited)}`);
        return name === 'source' ? answersOf(candidate) : [];
      },
    );

    expect([...calls]).toStrictEqual([`source:${String(awaited)}`, `result:${String(awaited)}`]);
  });

  it('keeps the await on the member of the source factory’s result', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory.ts',
      `
      function inner(value) { return value; }
      function relay({ part }) { return inner(part); }
      function source() { return { part: 'ready' }; }
      relay(source());
    `,
    );
    const [inner, relay, , invoked] = parsed.sourceFile.statements;
    assert(inner !== undefined && isFunctionDeclaration(inner));
    assert(relay !== undefined && isFunctionDeclaration(relay));
    const answer = inner.body?.statements[0];
    const handed = relay.body?.statements[0];
    assert(answer !== undefined && isReturnStatement(answer) && answer.expression !== undefined);
    assert(
      handed !== undefined &&
        isReturnStatement(handed) &&
        handed.expression !== undefined &&
        isCallExpression(handed.expression),
    );
    assert(
      invoked !== undefined &&
        isExpressionStatement(invoked) &&
        isCallExpression(invoked.expression),
    );
    const awaits = new Set<boolean | undefined>();
    const call = handed.expression;

    factoryAnswerSources(
      {
        fn: inner,
        answer: answer.expression,
        call,
        keys: [],
        awaitedAt: [0],
        parents: [{ fn: relay, call: invoked.expression }],
      },
      (candidate, awaited) => {
        if (isFunctionDeclaration(candidate) && candidate.name?.text === 'source')
          awaits.add(awaited);
        return [];
      },
    );

    expect([...awaits]).toStrictEqual([false]);
  });
});

describe('factory selection through a fallback', () => {
  it.each([
    { value: 'cached(useCache) || requested()', keys: [], awaitedAt: [] },
    {
      value: 'await (cached(useCache) ?? requested()).title',
      keys: ['title'],
      awaitedAt: [1],
    },
  ])('keeps both source calls in $value', ({ value, keys, awaitedAt }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory.ts',
      [
        'function cached(useCache: boolean) { return useCache ? { title: Promise.resolve("draft") } : undefined; }',
        'function requested() { return { title: Promise.resolve("published") }; }',
        `async function read(useCache: boolean) { return ${value}; }`,
      ].join('\n'),
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isFunctionDeclaration(read));
    const [answer] = answersOf(read);
    assert(answer !== undefined);

    expect(
      factorySelections(answer)
        .map(({ of, keys: path, awaitedAt: offsets }) => ({ call: of.getText(), path, offsets }))
        .toSorted((left, right) => left.call.localeCompare(right.call)),
    ).toStrictEqual([
      { call: 'cached(useCache)', path: keys, offsets: awaitedAt },
      { call: 'requested()', path: keys, offsets: awaitedAt },
    ]);
  });
});

describe('values stored by collection mutators on instance fields', () => {
  it.each([
    {
      statement: 'const items = this.items; items.push(original)',
      fields: [[['items', undefined], 'original']],
    },
    {
      statement:
        'const holder = this; const group = holder.group; const items = group.items; Array.prototype.push.call(items, original)',
      fields: [[['group', 'items', undefined], 'original']],
    },
    {
      statement: 'const group = this.group; group.items[0] = original',
      fields: [[['group', 'items', '0'], 'original']],
    },
    {
      statement: 'let items = this.items; items = []; items.push(original)',
      fields: [],
    },
    {
      statement: 'this.items.push(original)',
      fields: [[['items', undefined], 'original']],
    },
    {
      statement: 'this.group["items"].unshift(original, separate)',
      fields: [
        [['group', 'items', undefined], 'original'],
        [['group', 'items', undefined], 'separate'],
      ],
    },
    {
      statement: 'Array.prototype.splice.call(this.items, start, count, original)',
      fields: [[['items', undefined], 'original']],
    },
    {
      statement: 'Array.prototype.fill.apply(this.items, [original, start, count])',
      fields: [[['items', undefined], 'original']],
    },
    {
      statement: 'Map.prototype.set.call(this.labels, key, original, separate)',
      fields: [
        [['labels', undefined], 'key'],
        [['labels', undefined], 'original'],
      ],
    },
    {
      statement: 'const nearby = []; nearby.push(separate); this.items.includes(separate)',
      fields: [],
    },
  ])('reads paths and insertion values for $statement', ({ statement, fields }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'collections.ts',
      `class Panel {
        items = [];
        labels = new Map();
        group = { items: [] };
        constructor(original, separate, start, count, key) { ${statement}; }
      }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));

    const inserted = instanceFields(node)?.filter(({ keys }) => keys.length > 1);

    expect(inserted?.map(({ keys, value }) => [keys, value.getText()])).toStrictEqual(fields);
  });
});

describe('values stored directly on a collection instance', () => {
  it.each([
    {
      statement: 'this.push(original)',
      inserted: ['original'],
    },
    {
      statement: 'const list = this; (() => list.unshift(original))()',
      inserted: ['original'],
    },
    {
      statement: 'const list = this; Array.prototype.splice.call(list, 0, separate, original)',
      inserted: ['original'],
    },
    {
      statement: 'const nearby = []; nearby.push(separate); this.includes(separate)',
      inserted: [],
    },
    {
      statement: 'let list = this; list = []; list.push(separate)',
      inserted: [],
    },
    {
      statement: 'Object.assign(this, ...copies)',
      inserted: [],
    },
  ])('reads whole receiver insertions for $statement', ({ statement, inserted }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'collection-instance.ts',
      `class Items extends Array {
        constructor(original, separate, copies) { super(); ${statement}; }
      }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));

    const values = instanceFields(node)?.filter(({ keys }) => keys.length > 0);

    expect(values?.map(({ keys, value }) => [keys, value.getText()])).toStrictEqual(
      inserted.map((value) => [[undefined], value]),
    );
  });
});

describe('writes while evaluating destructuring assignment defaults', () => {
  it.each([
    { statement: '[this.item = (this.other = spare)] = [123]', keys: ['item'] },
    { statement: '[this.item = (this.other = spare)] = []', keys: ['item', 'other'] },
    { statement: '[this.item = (this.other = spare)] = items', keys: ['item', 'other'] },
    {
      statement: '[this.item = (this.other = spare)] = [undefined]',
      keys: ['item', 'other'],
    },
    {
      statement: '({ title: [this.item = (this.other = spare)] } = { title: [123] })',
      keys: ['item'],
    },
    {
      statement: '({ title: this[(this.key = "item")] = (this.other = spare) } = { title: 123 })',
      keys: ['key'],
    },
    {
      statement: '({ [(this.key = "title")]: this.item = (this.other = spare) } = items)',
      keys: ['item', 'key', 'other'],
    },
    { statement: '({ title = (this.other = spare) } = { title: 123 })', keys: [] },
    { statement: '({ title = (this.other = spare) } = {})', keys: ['other'] },
  ])('keeps only reachable initialization effects for $statement', ({ statement, keys }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'defaults.ts',
      `class Panel { constructor(items, spare) { ${statement}; } }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));

    const knownFields = new Set(instanceFields(node)?.flatMap(({ keys: path }) => path[0] ?? []));

    expect([...knownFields].toSorted((left, right) => left.localeCompare(right))).toStrictEqual(
      keys,
    );
  });
});

describe('source helpers during construction', () => {
  it('keeps one stored origin for two consecutive deliveries of the same receiver and value', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'repeated-receiver-input.ts',
      `
      function store(target, value) { target.item = value; }
      class Box { constructor(input) { store(this, input); store(this, input); } }
    `,
    );
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));

    expect(instanceFields(declared)?.map(({ value }) => value.getText())).toStrictEqual(['input']);
  });

  it('keeps the distinct captured value in each invocation of the same nested helper', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'repeated-captured-input.ts',
      `
      function forward(target, value) {
        function store(inner) { inner.item = value; }
        store(target);
      }
      class Box { constructor(first, second) { forward(this, first); forward(this, second); } }
    `,
    );
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));
    const captured = instanceFields(declared)?.map(({ keys, setter }) => {
      const input = setter?.outer?.helper?.inputs.given[1];
      return [keys[0], input?.getText()];
    });

    expect(captured).toStrictEqual([
      ['item', 'first'],
      ['item', 'second'],
    ]);
  });

  it('observes a descriptor change between equivalent helper calls', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'repeated-descriptor-input.ts',
      `
      function store(target, value) { target.item = value; }
      class Box {
        constructor(input) {
          store(this, input);
          Object.defineProperty(this, 'item', { value: {}, writable: true });
          store(this, input);
        }
        set item(value) { this.forwarded = value; }
      }
    `,
    );
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));

    expect(
      instanceFields(declared)?.map(({ keys, value }) => [keys[0], value.getText()]),
    ).toStrictEqual([
      ['forwarded', 'input'],
      ['item', '{}'],
      ['item', 'input'],
    ]);
  });

  it.each([
    ['const save = store.bind({}); save.call(this, input);', false],
    ['const save = store.bind(this); save.call({}, input);', true],
    ['const save = store.bind({}); save.apply(this, [input]);', false],
    ['const save = store.bind(this); Reflect.apply(save, {}, [input]);', true],
    ['const save = store.bind(this); save(input);', true],
    ['const save = store.bind({}); save.bind(this)(input);', false],
    ['const save = store.bind(this, input); save.bind({}, spare)();', true],
    ['const self = this; const save = store.bind(...[self]); save.apply({}, [input]);', true],
    ['outside.call(this, input);', false],
    [
      'const save = store.bind(this); function run(target) { save.call({}, input); } run(this);',
      true,
    ],
    [
      'const save = store.bind({}); function run() { save.call(this, input); } run.call(this);',
      false,
    ],
    ['store.call(this, input);', true],
    ['store.apply({}, [input]);', false],
  ] as const)('uses the bound instance for %s', (call, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'bound-instance-helper.ts',
      `function store(value) { this.item = value; }
      const outside = store.bind(this);
      class Box { constructor(input) { ${call} } }`,
    );
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));
    const fields = instanceFields(declared)?.filter(({ keys }) => keys[0] === 'item');

    expect(fields?.map(({ value }) => value.getText())).toStrictEqual(expected ? ['input'] : []);
  });

  it.each([
    {
      body: 'function fill(target) { target.item = original; }',
      call: 'fill(this);',
      expected: ['original'],
    },
    {
      body: 'function fill(target, value) { const box = target; box.item = value; }',
      call: 'fill(this, original);',
      expected: ['original'],
    },
    {
      body: 'function fill(target, value) { target.item = value; }',
      call: 'fill.call({}, this, original);',
      expected: ['original'],
    },
    {
      body: 'function fill(target, value) { target.item = value; }',
      call: 'fill.apply({}, [this, original]);',
      expected: ['original'],
    },
    {
      body: 'function fill(target, value) { this.item = value; target.item = spare; }',
      call: 'fill.call(this, {}, original);',
      expected: ['original'],
    },
    {
      body: 'function fill(target, unrelated) { unrelated.item = spare; this.item = spare; }',
      call: 'fill(this, {});',
      expected: [],
    },
    {
      body: 'function write(inner) { inner.item = original; } function fill(target) { write(target); }',
      call: 'fill(this);',
      expected: ['original'],
    },
    {
      body: 'function fill(target) { target.incoming = original; }',
      call: 'fill(this);',
      setter: 'set incoming(input) { this.item = input; }',
      expected: ['original'],
    },
  ])('follows the receiver passed to $body', ({ body, call, setter = '', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'passed-receiver.ts',
      `${body} class Box { constructor() { ${call} } ${setter} }`,
    );
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));
    const fields = instanceFields(declared)?.flatMap(({ keys, value }) =>
      keys[0] === 'item' ? [value.getText()] : [],
    );

    expect(fields).toStrictEqual(expected);
  });

  it.each([
    {
      scenario: 'an installed field with a constant computed key',
      declarations: `const key = 'make';
        class Parent { make() { this.item = inherited; } }
        class Box extends Parent {
          [key] = () => { this.item = actual; };
          ready = this.make();
        }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'a possible computed shadow',
      declarations: `class Parent { make() { this.item = inherited; } }
        class Box extends Parent {
          [unreadKey] = () => { this.item = actual; };
          ready = this.make();
        }`,
      actor: 'Box',
      values: ['actual', 'inherited'],
    },
    {
      scenario: 'a later fixed field after a possible shadow',
      declarations: `class Parent { make() { this.item = inherited; } }
        class Box extends Parent {
          [unreadKey] = () => { this.item = discarded; };
          make = () => { this.item = actual; };
          ready = this.make();
        }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'a private callable field replaced before its call',
      declarations: `class Box {
        #run = () => { this.item = initial; };
        constructor() { this.#run = () => { this.item = actual; }; this.#run(); }
      }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'a private callable field possibly replaced before its call',
      declarations: `class Box {
        #run = () => { this.item = initial; };
        constructor() { if (flag) this.#run = () => { this.item = actual; }; this.#run(); }
      }`,
      actor: 'Box',
      values: ['actual', 'initial'],
    },
    {
      scenario: 'a private callable field replaced only after its call',
      declarations: `class Box {
        #run = () => { this.item = initial; };
        constructor() { this.#run(); this.#run = () => { this.item = later; }; }
      }`,
      actor: 'Box',
      values: ['initial'],
    },
    {
      scenario: 'a private callable field replaced through a receiver alias',
      declarations: `class Box {
        #run = () => { this.item = initial; };
        constructor() { const self = this; self.#run = () => { this.item = actual; }; this.#run(); }
      }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'a derived private method before installation',
      declarations: `class Parent { constructor() { this.begin(); } begin() {} }
        class Box extends Parent {
          begin() { this.#write(); }
          #write() { this.item = unavailable; }
        }`,
      actor: 'Parent',
      values: [],
    },
    {
      scenario: 'a derived private method after installation',
      declarations: `class Parent {}
        class Box extends Parent {
          constructor() { super(); this.#write(); }
          #write() { this.item = actual; }
        }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'a private method referenced in nested class heritage',
      declarations: `class Box {
          constructor() { class Inner extends this.#base() { #base() {} } }
          #base() { this.item = actual; return class {}; }
        }`,
      actor: 'Box',
      values: ['actual'],
    },
    {
      scenario: 'an own override followed by an empty statement',
      declarations: `class Box {
          constructor() { this.make = () => { this.item = actual; }; ; this.make(); }
          make() { this.item = inherited; }
        }`,
      actor: 'Box',
      values: ['actual'],
    },
  ])('finds the possible helper writes for $scenario', ({ declarations, actor, values }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'construction-helpers.ts',
      `function run(unreadKey: string, flag: boolean) { ${declarations} return new Box().item; }`,
    );
    const [run] = parsed.sourceFile.statements;
    assert(run !== undefined && isFunctionDeclaration(run));
    const classes = run.body?.statements.filter((statement) => isClassDeclaration(statement));
    const declared = classes?.find((candidate) => candidate.name?.text === actor);
    const receiver = classes?.find((candidate) => candidate.name?.text === 'Box');
    assert(declared !== undefined && receiver !== undefined);

    const writes = instanceFields(declared, receiver)?.filter(({ keys }) => keys[0] === 'item');

    expect(
      writes
        ?.map(({ value }) => value.getText())
        .toSorted((left, right) => left.localeCompare(right)),
    ).toStrictEqual(values);
  });
});

describe('iteration targets and evaluated pattern effects', () => {
  it.each([
    {
      what: 'a sparse literal assigns once for its hole',
      statement: 'for (this.item of [,]) {}',
      keys: ['item'],
    },
    {
      what: 'an empty literal never assigns its iteration target',
      statement: 'for (this.item of []) {}',
      keys: [],
    },
    {
      what: 'an opaque iterable with no typed positions still has an iteration target',
      statement: 'const items: [] = readItems(); for (this.item of items) {}',
      keys: ['item'],
    },
    {
      what: 'an empty literal spread still never assigns its iteration target',
      statement: 'for (this.item of [...[]]) {}',
      keys: [],
    },
    {
      what: 'a prior getter may change the selected value before a default',
      statement:
        '({ early: ignored, item: choice = (this.saved = original) } = { get early() { this.item = undefined; return 0; }, item: {} as object | undefined })',
      keys: ['saved'],
    },
    {
      what: 'a simple getter that cannot change the selected value',
      statement:
        '({ early: ignored, item: choice = (this.saved = original) } = { get early() { return 0; }, item: {} })',
      keys: [],
    },
    {
      what: 'a quiet preceding property leaves a defined value selected',
      statement:
        '({ early: ignored, item: choice = (this.saved = original) } = { early: 1, item: {} })',
      keys: [],
    },
  ])('$what', ({ statement, keys }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'pattern-effects.ts',
      `class Holder { constructor(original) { let ignored, choice; ${statement}; } }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.flatMap(({ keys: path }) => path[0] ?? [])).toStrictEqual(keys);
  });
});

describe('constructor helper implementations selected at runtime', () => {
  const replace = 'this.#run = () => { this.item = original; };';
  const defaultWrite = replace.slice(0, -1);

  it.each([
    {
      what: 'an immediately invoked lexical arrow installs a replacement',
      source: `class Box { #run = () => {};
        constructor() { (() => { ${replace} })(); this.#run(); }
      }`,
      expected: ['original'],
    },
    {
      what: 'a missing immediate-arrow input executes its private replacement default',
      source: `class Box { #run = () => {};
        constructor() { ((install = (${defaultWrite})) => {})(); this.#run(); }
      }`,
      expected: ['original'],
    },
    {
      what: 'an explicitly defined immediate-arrow input skips its replacement default',
      source: `class Box { #run = () => {};
        constructor() { ((install = (${defaultWrite})) => {})(0); this.#run(); }
      }`,
      expected: [],
    },
    {
      what: 'an immediate arrow argument observes the earlier private helper',
      source: `class Box { #run = () => {};
        constructor() { (() => { ${replace} })(this.#run()); }
      }`,
      expected: [],
    },
    {
      what: 'a later iteration observes the helper installed after its earlier argument',
      source: `class Box { #run = () => {};
        constructor() { for (let i = 0; i < 2; i++) { (() => { ${replace} })(this.#run()); } }
      }`,
      expected: ['original'],
    },
    {
      what: 'a single iteration observes only the helper before the arrow body',
      source: `class Box { #run = () => {};
        constructor() { for (const ignored of [1]) { (() => { ${replace} })(this.#run()); } }
      }`,
      expected: [],
    },
    {
      what: 'a deferred arrow does not install a replacement',
      source: `class Box { #run = () => {};
        constructor() { const later = () => { ${replace} }; this.#run(); }
      }`,
      expected: [],
    },
    {
      what: 'an unreachable immediate arrow does not install a replacement',
      source: `class Box { #run = () => {};
        constructor() { if (false) (() => { ${replace} })(); this.#run(); }
      }`,
      expected: [],
    },
    {
      what: 'the next loop iteration can call a later private replacement',
      source: `class Box { #run = () => {};
        constructor() { for (let i = 0; i < 2; i++) { this.#run(); ${replace} } }
      }`,
      expected: ['original'],
    },
    {
      what: 'a singleton iteration cannot call a later replacement',
      source: `class Box { #run = () => {};
        constructor() { for (const ignored of [1]) { this.#run(); ${replace} } }
      }`,
      expected: [],
    },
    {
      what: 'a later straight-line assignment cannot replace an earlier call',
      source: `class Box { #run = () => {}; constructor() { this.#run(); ${replace} } }`,
      expected: [],
    },
    {
      what: 'an earlier helper reaches the private field before its replacement',
      source: `class Box { #run = () => { this.item = earlier; };
        invoke() { this.#run(); }
        constructor() { this.invoke(); ${replace} }
      }`,
      expected: ['earlier'],
    },
    {
      what: 'a nested helper reaches the private field after its replacement',
      source: `class Box { #run = () => { this.item = earlier; };
        invoke() { this.relay(); }
        relay() { this.#run(); }
        constructor() { ${replace} this.invoke(); }
      }`,
      expected: ['original'],
    },
    {
      what: 'a private replacement reaches an ordinary source helper given the receiver',
      source: `class Box { #run = () => { this.item = earlier; };
        constructor() {
          function invoke(target) { target.#run(); }
          ${replace} invoke(this);
        }
      }`,
      expected: ['original'],
    },
    {
      what: 'a repeated constructor helper can reach a later private replacement',
      source: `class Box { #run = () => { this.item = earlier; };
        invoke() { this.#run(); }
        constructor() { for (const pass of [1, 2]) { this.invoke(); ${replace} } }
      }`,
      expected: ['earlier', 'original'],
    },
    {
      what: 'a singleton constructor helper reaches only the initial private field',
      source: `class Box { #run = () => { this.item = earlier; };
        invoke() { this.#run(); }
        constructor() { for (const pass of [1]) { this.invoke(); ${replace} } }
      }`,
      expected: ['earlier'],
    },
    {
      what: 'a computed prototype method can override a named inherited helper',
      source: `class Parent { make() {} } class Box extends Parent {
        [selector]() { this.item = original; }
        ready = this.make();
      }`,
      expected: ['original'],
    },
    {
      what: 'a later named method excludes an earlier computed candidate',
      source: `class Box {
        [selector]() { this.item = original; }
        make() {}
        ready = this.make();
      }`,
      expected: [],
    },
    {
      what: 'a later computed candidate does not restore an overwritten earlier candidate',
      source: `class Box {
        [earlier]() { this.item = original; }
        make() {}
        [later]() {}
        ready = this.make();
      }`,
      expected: [],
    },
    {
      what: 'an installed base field takes precedence over a computed prototype candidate',
      source: `class Parent { make = () => {}; } class Box extends Parent {
        [selector]() { this.item = original; }
        ready = this.make();
      }`,
      expected: [],
    },
    {
      what: 'a dynamic own-receiver key can select a source helper',
      source: `class Box { make() { this.item = original; }
        constructor(selector: 'make') { this[selector](); }
      }`,
      expected: ['original'],
    },
    {
      what: 'a dynamic selector can choose a method whose declared name is also unresolved',
      source: `class Box { [selector]() { this.item = original; }
        constructor(choice: string) { this[choice](); }
      }`,
      expected: ['original'],
    },
    {
      what: 'a dynamic key cannot recover a prototype method shadowed by an installed field',
      source: `class Parent { make() { this.item = original; } }
        class Box extends Parent { make = () => {}; constructor(name: 'make') { super(); this[name](); } }`,
      expected: [],
    },
    {
      what: 'a dynamic inherited key preserves an already installed callable field',
      source: `class Parent { make = () => { this.item = original; }; }
        class Box extends Parent { constructor(selector: 'make') { super(); this[selector](); } }`,
      expected: ['original'],
    },
    {
      what: 'a public selector cannot call a lexically private helper',
      source: `class Box { #make() { this.item = original; } quiet() {}
        constructor(selector: 'quiet') { this[selector](); }
      }`,
      expected: [],
    },
    {
      what: 'a constant own-receiver key selects its single written method',
      source: `class Box { make() { this.item = original; } quiet() { this.item = spare; }
        constructor() { this['make'](); }
      }`,
      expected: ['original'],
    },
  ])('$what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'runtime-constructor-helpers.ts', source);
    const declared = parsed.sourceFile.statements.at(-1);
    assert(declared !== undefined && isClassDeclaration(declared));
    const result = instanceFields(declared)?.flatMap(({ keys, value }) =>
      keys[0] === 'item' ? [value.getText()] : [],
    );

    expect(result).toStrictEqual(expected);
  });
});

describe('own receiver setters executed during instance construction', () => {
  it.each([
    {
      what: 'a constructor assignment forwards its value through a source setter',
      source: `class Box { constructor(value) { this.item = value; }
        set item(input) { this.payload = input; }
      }`,
      expected: [['payload', 'value']],
    },
    {
      what: 'a setter-only write retains the captured input without storing the right-hand side',
      source: `class Box { constructor() { this.item = {}; }
        set item(input) { this.payload = original; }
      }`,
      expected: [['payload', 'original']],
    },
    {
      what: 'an inherited setter paired with its getter sees the actual receiver',
      source: `class Base { set item(input) { this.payload = input; } get item() { return {}; } }
        class Box extends Base { constructor(value) { super(); this['item'] = value; } }`,
      expected: [['payload', 'value']],
    },
    {
      what: 'a nearer setter is selected without invoking a farther setter',
      source: `class Base { set item(input) { this.payload = earlier; } }
        class Box extends Base { constructor() { super(); this.item = {}; }
          set item(input) { this.payload = chosen; }
        }`,
      expected: [['payload', 'chosen']],
    },
    {
      what: 'an installed own data property shadows an inherited setter',
      source: `class Base { set item(input) { this.payload = original; } }
        class Box extends Base { item = {}; constructor(value) { super(); this.item = value; } }`,
      expected: [
        ['item', '{}'],
        ['item', 'value'],
      ],
    },
    {
      what: 'a named own method shadows an inherited setter',
      source: `class Base { set item(input) { this.payload = original; } }
        class Box extends Base { item() {} constructor(value) { super(); this.item = value; } }`,
      expected: [['item', 'value']],
    },
    {
      what: 'a field initializer invokes a setter before its later own field is installed',
      source: `class Base { set item(input) { this.payload = input; } }
        class Box extends Base { ready = this.item = value; item = {}; }`,
      expected: [
        ['payload', 'value'],
        ['ready', 'this.item = value'],
        ['item', '{}'],
      ],
    },
    {
      what: 'a setter body can make a guarded second write without unbounded tracing',
      source: `class Box { constructor() { this.item = first; }
        set item(input) { this.payload = original; if (input !== done) this.item = done; }
      }`,
      expected: [
        ['payload', 'original'],
        ['payload', 'original'],
      ],
    },
    {
      what: 'a native own-property definition never invokes a setter',
      source: `class Box { constructor(value) { Object.defineProperty(this, 'item', { value }); }
        set item(input) { this.payload = original; }
      }`,
      expected: [['item', 'value']],
    },
  ])('$what', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'constructor-setters.ts', source);
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));
    const fields = instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]);

    expect(fields).toStrictEqual(expected);
  });

  it.each([
    {
      first: 'this.second = input;',
      second: 'this.payload = { entry: next };',
      expected: ['{ entry: next }', 'second', 'value', undefined],
    },
    {
      first: 'this.second = input.entry;',
      second: 'this.payload = next;',
      expected: ['input.entry', 'first', 'value', undefined],
    },
  ])('retains the lexical inputs for $first then $second', ({ first, second, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'forwarded-setter-inputs.ts',
      `class Box { constructor(value) { this.first = value; }
        set first(input) { ${first} }
        set second(next) { ${second} }
      }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));
    const field = instanceFields(node)?.find(({ keys }) => keys[0] === 'payload');
    assert(field?.setter !== undefined);
    const { setter, value } = field;

    expect([
      value.getText(),
      setter.declaration?.name.getText(),
      setter.value.getText(),
      setter.outer,
    ]).toStrictEqual(expected);
  });

  it('follows the same helper call separately for each constructor setter invocation', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'repeated-setter-helper.ts',
      `class Box {
        constructor(original) { this.item = 0; this.item = original; }
        set item(input) { this.commit(input); }
        commit(received) { this.payload = received; }
      }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));
    const values = instanceFields(node)?.flatMap(({ keys, setter, value }) =>
      keys[0] === 'payload' ? [[value.getText(), setter?.value.getText()]] : [],
    );

    expect(values).toStrictEqual([
      ['input', '0'],
      ['input', 'original'],
    ]);
  });
});

describe('own data definitions before constructor setter dispatch', () => {
  const descriptor = '{ value: {}, writable: true }';
  const define = (receiver: string, key: string): string =>
    `Object.defineProperty(${receiver}, ${key}, ${descriptor});`;
  const setter = 'set item(value) { this.payload = captured; }';

  it.each([
    {
      what: 'a direct own definition shadows the later setter',
      body: `${define('this', "'item'")} this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
      ],
    },
    {
      what: 'the earlier setter still runs before the own definition',
      body: `this.item = original; ${define('this', "'item'")}`,
      expected: [
        ['payload', 'captured'],
        ['item', '{}'],
      ],
    },
    {
      what: 'a conditional definition retains both writes after the branch',
      body: `if (flag) { ${define('this', "'item'")} } this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'an omitted writable stays read-only after a conditional readonly definition',
      body: `if (flag) {
        Object.defineProperty(this, 'item', { value: 0, writable: false, configurable: true });
      }
      Object.defineProperty(this, 'item', { value: 1 });
      this.item = original;`,
      expected: [
        ['item', '0'],
        ['item', '1'],
      ],
    },
    {
      what: 'an omitted writable retains possible writes after a conditional writable definition',
      body: `if (flag) { ${define('this', "'item'")} }
        Object.defineProperty(this, 'item', { value: 1 });
        this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', '1'],
        ['item', 'original'],
      ],
    },
    {
      what: 'a conditional readonly definition permits only the remaining setter path',
      body: `if (flag) { Object.defineProperty(this, 'item', { value: 0, writable: false }); }
        this.item = original;`,
      expected: [
        ['item', '0'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'an unresolved definition key retains both kinds of write',
      body: `${define('this', 'key')} this.item = original;`,
      expected: [
        [undefined, '{}'],
        ['item', 'original'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'a definition on the same branch dominates a later write on that branch',
      body: `if (flag) { ${define('this', "'item'")} this.item = original; }`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
      ],
    },
    {
      what: 'a definition in the other branch cannot shadow this assignment',
      body: `if (flag) { ${define('this', "'item'")} } else { this.item = original; }`,
      expected: [
        ['item', '{}'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'a definition on another receiver leaves the setter selected',
      body: `const other = {}; ${define('other', "'item'")} this.item = original;`,
      expected: [['payload', 'captured']],
    },
    {
      what: 'a definition of another public key leaves the setter selected',
      body: `${define('this', "'other'")} this.item = original;`,
      expected: [
        ['other', '{}'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'an unchecked reflected definition preserves a possible setter',
      body: `${define('this', "'payload'")} Object.preventExtensions(this);
        Reflect.defineProperty(this, 'item', ${descriptor});
        this.item = original;`,
      expected: [
        ['payload', '{}'],
        ['item', '{}'],
        ['item', 'original'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'the earlier definition also dominates a followed helper assignment',
      body: `${define('this', "'item'")} this.write();`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
      ],
    },
    {
      what: 'an alias of the constructor receiver sees the same own property',
      body: `const box = this; ${define('box', "'item'")} this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
      ],
    },
    {
      what: 'a fresh definition without writable installs a read-only property',
      body: "Object.defineProperty(this, 'item', { value: 0 }); this.item = original;",
      expected: [['item', '0']],
    },
    {
      what: 'redefining without writable preserves an earlier writable definition',
      body: `${define('this', "'item'")}
        Object.defineProperty(this, 'item', { value: 0 }); this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', '0'],
        ['item', 'original'],
      ],
    },
    {
      what: 'redefining without writable preserves an earlier read-only definition',
      body: `Object.defineProperty(this, 'item', { value: 1 });
        Object.defineProperty(this, 'item', { value: 1 }); this.item = original;`,
      expected: [
        ['item', '1'],
        ['item', '1'],
      ],
    },
    {
      what: 'redefining without writable preserves an initialized class field',
      fields: 'item = 1;',
      body: "Object.defineProperty(this, 'item', { value: 0 }); this.item = original;",
      expected: [
        ['item', '1'],
        ['item', '0'],
        ['item', 'original'],
      ],
    },
    {
      what: 'deletion through one of two possible keys preserves both paths',
      body: `Object.defineProperty(this, 'item', { value: {}, writable: true, configurable: true });
        delete this[flag ? 'item' : 'other']; this.item = original;`,
      expected: [
        ['item', '{}'],
        ['item', 'original'],
        ['payload', 'captured'],
      ],
    },
    {
      what: 'a deleted own property allows the setter to run again',
      body: `Object.defineProperty(this, 'item', { value: {}, writable: true, configurable: true });
        delete this.item; this.item = original;`,
      expected: [
        ['item', '{}'],
        ['payload', 'captured'],
      ],
    },
  ])('$what', ({ body, fields = '', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'own-data-constructor-setter.ts',
      `class Box { ${fields} constructor() { ${body} } ${setter} write() { this.item = original; } }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));
    const values = instanceFields(node)?.map(({ keys, value }) => [keys[0], value.getText()]);

    expect(values).toStrictEqual(expected);
  });
});

describe('omitted writable after a constructor assignment', () => {
  const define = "Object.defineProperty(this, 'item', { value: 1 });";
  const assign = 'this.item = original;';

  it.each([
    {
      what: 'an earlier ordinary assignment supplies a writable own property',
      body: `this.item = 0; ${define} ${assign}`,
      expected: ['0', '1', 'original'],
    },
    {
      what: 'a conditional assignment supplies a possibly writable own property',
      body: `if (flag) this.item = 0; ${define} ${assign}`,
      expected: ['0', '1', 'original'],
    },
    {
      what: 'an assignment through the same receiver alias supplies writability',
      body: `const box = this; box.item = 0; ${define} ${assign}`,
      expected: ['0', '1', 'original'],
    },
    {
      what: 'a helper can create the property before the constructor definition',
      body: `this.install(); ${define} ${assign}`,
      member: 'install() { this.item = 0; }',
      expected: ['0', '1', 'original'],
    },
    {
      what: 'an omitted helper argument still creates the writable property',
      body: `this.install(); ${define} ${assign}`,
      member: 'install(value) { this.item = value; }',
      expected: ['1', 'original'],
    },
    {
      what: 'an omitted helper argument consumed by a setter creates no own data property',
      body: `this.install(); ${define} ${assign}`,
      member: 'install(value) { this.item = value; } set item(value) { this.other = value; }',
      expected: ['1'],
    },
    {
      what: 'a definite deletion removes the property created with an omitted helper argument',
      body: `this.install(); delete this.item; ${define} ${assign}`,
      member: 'install(value) { this.item = value; }',
      expected: ['1'],
    },
    {
      what: 'a same-receiver reflected assignment can create the writable property',
      body: `Reflect.set(this, 'item', 0); ${define} ${assign}`,
      expected: ['0', '1', 'original'],
    },
    {
      what: 'a write consumed by an earlier setter creates no own data property',
      body: `this.item = 0; ${define} ${assign}`,
      member: 'set item(value) { this.other = value; }',
      expected: ['1'],
    },
    {
      what: 'a definite intervening deletion removes prior writability',
      body: `this.item = 0; delete this.item; ${define} ${assign}`,
      expected: ['0', '1'],
    },
    {
      what: 'a write in the opposite branch cannot supply writability',
      body: `if (flag) { this.item = 0; } else { ${define} ${assign} }`,
      expected: ['0', '1'],
    },
    {
      what: 'an ordinary write cannot restore writability to a read-only property',
      body: `${define} this.item = 0; ${define} ${assign}`,
      expected: ['1', '1'],
    },
  ])('$what', ({ body, member = '', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'assignment-before-own-definition.ts',
      `class Box { constructor(original, flag) { ${body} } ${member} }`,
    );
    const [node] = parsed.sourceFile.statements;
    assert(node !== undefined && isClassDeclaration(node));
    const values = instanceFields(node)?.flatMap(({ keys, value }) =>
      keys.length === 1 && keys[0] === 'item' ? [value.getText()] : [],
    );

    expect(values).toStrictEqual(expected);
  });
});

describe('reflected instance assignments during construction', () => {
  it.each([
    {
      what: 'a getter without a setter cannot install the reflected argument',
      write: "Reflect.set(this, 'item', original);",
      setter: 'get item() { return {}; }',
      expected: [],
    },
    {
      what: 'a getter replacing a prototype method blocks the reflected argument',
      write: "Reflect.set(this, 'item', original);",
      setter: 'item() {} get item() { return {}; }',
      expected: [],
    },
    {
      what: 'a prototype method replacing a getter permits the reflected argument',
      write: "Reflect.set(this, 'item', original);",
      setter: 'get item() { return {}; } item() {}',
      expected: [[['item'], 'original']],
    },
    {
      what: 'an explicit class prototype setter runs on the actual instance',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: "Reflect.set(Source.prototype, 'item', original, this);",
      expected: [[['saved'], 'original']],
    },
    {
      what: 'an aliased source prototype keeps an inherited setter',
      setup: `class Base { set item(input) { this.saved = input; } }
        class Source extends Base {} const prototype = Source.prototype;`,
      write: "Reflect.set(prototype, 'item', original, this);",
      expected: [[['saved'], 'original']],
    },
    {
      what: 'a distinct source instance contributes its inherited setter',
      setup: `class Base { set item(input) { this.saved = input; } }
        class Source extends Base {} const lookup = new Source();`,
      write: "Reflect.set(lookup, 'item', original, this);",
      expected: [[['saved'], 'original']],
    },
    {
      what: 'the distinct lookup instance own field shadows its inherited setter',
      setup: `class Base { set item(input) { this.saved = input; } }
        class Source extends Base { item = {}; } const lookup = new Source();`,
      write: "Reflect.set(lookup, 'item', original, this);",
      expected: [[['item'], 'original']],
    },
    {
      what: 'an earlier own data descriptor on a separate lookup permits data storage',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: `const lookup = new Source();
        Object.defineProperty(lookup, 'item', { value: {}, writable: true });
        Reflect.set(lookup, 'item', original, this);`,
      expected: [[['item'], 'original']],
    },
    {
      what: 'a captured lookup descriptor preserves the possible data write',
      setup: `class Source { set item(input) { this.saved = input; } }
        const lookup = new Source(); Object.defineProperty(lookup, 'item', { value: {}, writable: true });`,
      write: "Reflect.set(lookup, 'item', original, this);",
      expected: [
        [['item'], 'original'],
        [['saved'], 'original'],
      ],
    },
    {
      what: 'an earlier readonly descriptor blocks a separate reflected write',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: `const lookup = new Source();
        Object.defineProperty(lookup, 'item', { value: {}, writable: false });
        Reflect.set(lookup, 'item', original, this);`,
      expected: [],
    },
    {
      what: 'an unrelated or later lookup descriptor does not shadow its setter',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: `const lookup = new Source(); const other = new Source();
        Object.defineProperty(other, 'item', { value: {}, writable: true });
        Object.defineProperty(lookup, 'spare', { value: {}, writable: true });
        Reflect.set(lookup, 'item', original, this);
        Object.defineProperty(lookup, 'item', { value: {}, writable: true });`,
      expected: [[['saved'], 'original']],
    },
    {
      what: 'deleting a lookup descriptor restores its inherited setter',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: `const lookup = new Source();
        Object.defineProperty(lookup, 'item', { value: {}, writable: true, configurable: true });
        delete lookup.item; Reflect.set(lookup, 'item', original, this);`,
      expected: [[['saved'], 'original']],
    },
    {
      what: 'a descriptor for either lookup retains both setter and writable data paths',
      setup: 'class Source { set item(input) { this.saved = input; } }',
      write: `const lookup = new Source(); const other = new Source();
        Object.defineProperty(flag ? lookup : other, 'item', { value: {}, writable: true });
        Reflect.set(lookup, 'item', original, this);`,
      expected: [
        [['item'], 'original'],
        [['saved'], 'original'],
      ],
    },
    {
      what: 'a getter-only explicit prototype blocks a reflected write',
      setup: 'class Source { get item() { return {}; } }',
      write: "Reflect.set(Source.prototype, 'item', original, this);",
      expected: [],
    },
    {
      what: 'a writable prototype method still permits a data write on the actual instance',
      setup: `class Base { set item(input) { this.saved = input; } }
        class Source extends Base { item() {} }`,
      write: "Reflect.set(Source.prototype, 'item', original, this);",
      expected: [[['item'], 'original']],
    },
    {
      what: 'a reflected assignment on the constructor receiver',
      write: "Reflect.set(this, 'item', original);",
      expected: [[['item'], 'original']],
    },
    {
      what: 'a reflected assignment from a stable native alias',
      write: "const store = Reflect.set; store(this, 'item', original);",
      expected: [[['item'], 'original']],
    },
    {
      what: 'a reflected assignment with an explicit alias of the receiver',
      write: "const box = this; Reflect.set(this, 'item', original, box);",
      expected: [[['item'], 'original']],
    },
    {
      what: 'a different explicit receiver cannot install the constructor’s field',
      write: "const other = {}; Reflect.set(this, 'item', original, other);",
      expected: [],
    },
    {
      what: 'the own receiver is installed from a plain distinct lookup target',
      write: "Reflect.set({ item: {} }, 'item', original, this);",
      setter: 'set item(input) { this.payload = input; }',
      expected: [[['item'], 'original']],
    },
    {
      what: 'a reflected assignment invokes a source setter on the same receiver',
      write: "Reflect.set(this, 'item', original);",
      setter: 'set item(input) { this.payload = input; }',
      expected: [[['payload'], 'original']],
    },
    {
      what: 'a native own data definition shadows the setter before Reflect.set',
      write:
        "Object.defineProperty(this, 'item', { value: {}, writable: true }); Reflect.set(this, 'item', original);",
      setter: 'set item(input) { this.payload = input; }',
      expected: [
        [['item'], '{}'],
        [['item'], 'original'],
      ],
    },
    {
      what: 'an explicit different target accessor cannot copy its argument as data',
      write: "Reflect.set({ set item(input) {} }, 'item', original, this);",
      expected: [],
    },
    {
      what: 'an unresolved reflected key remains a possible instance field',
      write: 'Reflect.set(this, key, original);',
      expected: [[[undefined], 'original']],
    },
    {
      what: 'a reflected write into an instance-held record keeps its path',
      write: "this.saved = {}; Reflect.set(this.saved, 'item', original);",
      expected: [
        [['saved'], '{}'],
        [['saved', 'item'], 'original'],
      ],
    },
  ])('$what', ({ write, setter = '', setup = '', expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'reflect-set-fields.ts',
      `${setup} class Box { constructor(original, key) { ${write} } ${setter} }`,
    );
    const node = parsed.sourceFile.statements.at(-1);
    assert(node !== undefined && isClassDeclaration(node));
    const found = instanceFields(node)?.map(({ keys, value }) => [keys, value.getText()]);

    expect(found).toStrictEqual(expected);
  });
});
