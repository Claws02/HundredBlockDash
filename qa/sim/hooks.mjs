// Module hooks: every renderer, UI, audio and minigame module the turn engine
// imports is swapped for a generated stub that exports the same names. The
// turn engine itself (src/core, src/config) runs for real.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STUB = [
    /\/src\/engine\//, /\/src\/ui\//, /\/src\/net\//,
    /\/src\/claw-core\/engine\//, /\/src\/claw-core\/minigames\//, /\/src\/claw-core\/net\//,
    /\/src\/claw-core\/config\/MinigameLayout\.js$/,
];
const STUBS_URL = new URL('./stubs.mjs', import.meta.url).href;

export async function load(url, context, next) {
    if (url.startsWith('file:') && STUB.some(r => r.test(url))) {
        const src = readFileSync(fileURLToPath(url), 'utf8');
        const names = new Set();
        for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
        for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm))
            m[1].split(',').map(s => s.trim()).filter(Boolean).forEach(s => names.add(s.split(/\s+as\s+/).pop().trim()));
        const rel = url.replace(/^.*\/src\//, 'src/');
        let out = `import { makeStub } from ${JSON.stringify(STUBS_URL)};\nconst S = makeStub(${JSON.stringify(rel)});\n`;
        for (const n of names) out += `export const ${n} = S[${JSON.stringify(n)}];\n`;
        if (/^export\s+default/m.test(src)) out += `export default S.default;\n`;
        return { format: 'module', source: out, shortCircuit: true };
    }
    return next(url, context);
}
