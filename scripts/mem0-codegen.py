"""Generate the upstream layer of the native Mem0 port from a mem0ai wheel.

Reads the wheel with zipfile and its sources with ast only: constants come
from ast.literal_eval, function hashes from ast.get_source_segment. Nothing
of mem0 is imported or executed. Run it isolated:

  python3 -I scripts/mem0-codegen.py <mem0ai-*.whl>                  # write
  python3 -I scripts/mem0-codegen.py <mem0ai-*.whl> --accept-pipeline
  python3 -I scripts/mem0-codegen.py <mem0ai-*.whl> --inspect        # JSON

Write mode regenerates lib/mem0-upstream.generated.js (the prompt texts and
constants, plus MEM0_REFERENCE_VERSION), refreshes scripts/mem0-upstream.json
(version, wheel, file, prompt and helper hashes) and the release named in
NOTICE. The `pipeline` hashes (the add/search functions of main.py that the
hand-written port follows) are kept as they are unless --accept-pipeline is
given: refresh them only after porting the pipeline changes by hand.

The tracked helper and pipeline functions are the keys of the `helpers` and
`pipeline.functions` maps in scripts/mem0-upstream.json ("<file>::<name>" or
"<file>::<Class>.<method>").
"""
import ast
import hashlib
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFERENCE = os.path.join(ROOT, 'scripts', 'mem0-upstream.json')
GENERATED = os.path.join(ROOT, 'lib', 'mem0-upstream.generated.js')
NOTICE = os.path.join(ROOT, 'NOTICE')

PROMPTS_PY = 'mem0/configs/prompts.py'
# Module-level string constants of prompts.py copied verbatim, in file order.
PROMPT_CONSTANTS = ['ADDITIVE_EXTRACTION_PROMPT', 'AGENT_CONTEXT_SUFFIX']
NUMBER_CONSTANTS = ['PAST_MESSAGE_TRUNCATION_LIMIT']


def sha256(data):
    if isinstance(data, str):
        data = data.encode('utf-8')
    return hashlib.sha256(data).hexdigest()


def read_wheel(path):
    with open(path, 'rb') as fh:
        raw = fh.read()
    with zipfile.ZipFile(path) as wheel:
        names = wheel.namelist()
        metadata = [n for n in names if n.endswith('.dist-info/METADATA') and n.count('/') == 1]
        if len(metadata) != 1:
            raise SystemExit('no unique .dist-info/METADATA in the wheel')
        meta = wheel.read(metadata[0]).decode('utf-8')
        sources = {n: wheel.read(n) for n in names if n.startswith('mem0/') and n.endswith('.py')}
    fields = dict(re.findall(r'^(Name|Version): (.+)$', meta, re.M))
    return {
        'package': fields.get('Name', '').strip(),
        'version': fields.get('Version', '').strip(),
        'filename': os.path.basename(path),
        'sha256': sha256(raw),
        'sources': sources,
    }


class Source:
    def __init__(self, raw):
        self.text = raw.decode('utf-8')
        self.tree = ast.parse(self.text)

    def assignment(self, name):
        for node in self.tree.body:
            if isinstance(node, ast.Assign) and any(getattr(t, 'id', None) == name for t in node.targets):
                return ast.literal_eval(node.value)
        raise KeyError(name)

    def function(self, qualname):
        scope = self.tree.body
        parts = qualname.split('.')
        for index, part in enumerate(parts):
            last = index == len(parts) - 1
            kinds = (ast.FunctionDef, ast.AsyncFunctionDef) if last else (ast.ClassDef,)
            found = next((n for n in scope if isinstance(n, kinds) and n.name == part), None)
            if found is None:
                return None
            scope = found.body
        return found

    def function_hash(self, qualname):
        node = self.function(qualname)
        return sha256(ast.get_source_segment(self.text, node)) if node else None


def language_requirement(prompts):
    """The string `generate_additive_extraction_prompt` appends under `if use_input_language:`."""
    fn = prompts.function('generate_additive_extraction_prompt')
    for node in ast.walk(fn):
        if isinstance(node, ast.If) and isinstance(node.test, ast.Name) and node.test.id == 'use_input_language':
            call = node.body[0].value if isinstance(node.body[0], ast.Expr) else None
            if isinstance(call, ast.Call) and len(call.args) == 1:
                return ast.literal_eval(call.args[0])
    raise SystemExit('generate_additive_extraction_prompt: `if use_input_language: sections.append("...")` not found')


def tracked(sources, keys):
    parsed = {}
    out = {}
    for key in keys:
        rel, qualname = key.split('::', 1)
        if rel not in sources:
            out[key] = None
            continue
        if rel not in parsed:
            parsed[rel] = Source(sources[rel])
        out[key] = parsed[rel].function_hash(qualname)
    return out


def inspect(wheel, reference):
    sources = wheel['sources']
    prompts = Source(sources[PROMPTS_PY])
    texts = {name: prompts.assignment(name) for name in PROMPT_CONSTANTS}
    texts['LANGUAGE_REQUIREMENT'] = language_requirement(prompts)
    for name, value in texts.items():
        if not isinstance(value, str):
            raise SystemExit(f'{name} is not a string literal')
    constants = {name: prompts.assignment(name) for name in NUMBER_CONSTANTS}
    return {
        'package': wheel['package'],
        'version': wheel['version'],
        'wheel': {'filename': wheel['filename'], 'sha256': wheel['sha256']},
        'files': {rel: (sha256(sources[rel]) if rel in sources else None) for rel in reference['files']},
        'texts': texts,
        'prompts': {name: sha256(value) for name, value in texts.items()},
        'constants': constants,
        'helpers': tracked(sources, reference['helpers']),
        'pipeline': tracked(sources, reference['pipeline']['functions']),
    }


def js_template(text):
    """A JS template literal whose value is exactly `text`."""
    out = []
    for index, ch in enumerate(text):
        if ch == '\\':
            out.append('\\\\')
        elif ch == '`':
            out.append('\\`')
        elif ch == '$' and text[index + 1:index + 2] == '{':
            out.append('\\$')
        elif ch == '\n':
            out.append('\n')
        elif ord(ch) < 0x20 or ch == '\x7f':
            out.append('\\u%04x' % ord(ch))
        else:
            out.append(ch)
    return '`' + ''.join(out) + '`'


def render(info):
    texts = info['texts']
    lines = [
        '// GENERATED by scripts/mem0-codegen.py from %s %s' % (info['package'], info['version']),
        '// (%s, sha256 %s). Do not edit: regenerate.' % (info['wheel']['filename'], info['wheel']['sha256']),
        '//',
        '// Copied verbatim from mem0/configs/prompts.py, https://github.com/mem0ai/mem0',
        '// Copyright 2023 Taranjeet Singh (as stated in the mem0ai LICENSE).',
        '// Licensed under the Apache License, Version 2.0; see NOTICE and',
        '// http://www.apache.org/licenses/LICENSE-2.0',
        '',
        '/** mem0ai version these prompts and rules were taken from. */',
        "export const MEM0_REFERENCE_VERSION = %s" % json.dumps(info['version']).replace('"', "'"),
        '',
    ]
    for name, value in info['constants'].items():
        lines += ['/** `%s` of prompts.py. */' % name, 'export const %s = %s' % (name, json.dumps(value)), '']
    for name in PROMPT_CONSTANTS:
        lines += ['/** `%s` of prompts.py. */' % name, 'export const %s = %s' % (name, js_template(texts[name])), '']
    lines += [
        '/** The `use_input_language=True` section of `generate_additive_extraction_prompt`. */',
        'export const LANGUAGE_REQUIREMENT = %s' % js_template(texts['LANGUAGE_REQUIREMENT']),
        '',
    ]
    return '\n'.join(lines)


def write(info, reference, accept_pipeline):
    with open(GENERATED, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(render(info))
    pipeline = reference['pipeline']
    if accept_pipeline:
        pipeline = {'version': info['version'], 'functions': info['pipeline']}
    updated = {
        'package': info['package'] or reference['package'],
        'version': info['version'],
        'wheel': info['wheel'],
        'files': info['files'],
        'prompts': info['prompts'],
        'constants': info['constants'],
        'helpers': info['helpers'],
        'pipeline': pipeline,
    }
    with open(REFERENCE, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(updated, fh, indent=2, ensure_ascii=False)
        fh.write('\n')
    with open(NOTICE, encoding='utf-8') as fh:
        notice = fh.read()
    notice = re.sub(r'^mem0ai release \S+,', 'mem0ai release %s,' % info['version'], notice, count=1, flags=re.M)
    with open(NOTICE, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(notice)


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 1:
        raise SystemExit(__doc__)
    with open(REFERENCE, encoding='utf-8') as fh:
        reference = json.load(fh)
    info = inspect(read_wheel(args[0]), reference)
    if '--inspect' in argv:
        info = {k: v for k, v in info.items() if k != 'texts'}
        json.dump(info, sys.stdout, indent=2, ensure_ascii=False)
        sys.stdout.write('\n')
        return
    write(info, reference, '--accept-pipeline' in argv)
    print('%s %s: wrote %s, %s, NOTICE' % (info['package'], info['version'], os.path.relpath(GENERATED, ROOT), os.path.relpath(REFERENCE, ROOT)))


if __name__ == '__main__':
    main(sys.argv[1:])
