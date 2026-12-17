// ============================================================
// REALM LIFE — ambient creatures and motion in Hundred Block Dash's realms.
// ============================================================
//
// Woods:  birds circling (a flock over the giant tree), deer grazing and
//         rabbits hopping near the island's edge.
// Ember:  lava bubbling up and popping in the pools, embers rising off the
//         volcano and the pools.
// Fae:    fireflies wandering and blinking low over the glade, clusters of
//         glowing mushrooms that pulse slowly.
// Void:   shards drifting and turning over the island, now and then a comet
//         streaking down past the island's edge.
//
// BUILT TO COST NEXT TO NOTHING. One InstancedMesh (or one Points) per kind,
// each with its own small geometry and one material: seven draw calls for
// every creature on the board, and only the ones in view are drawn (each
// kind's bounding sphere is set to cover everything it does, so the renderer's
// own frustum test skips a realm that is out of shot, and a kind more than
// LIFE_FAR from the camera is switched off outright). Nothing is moved on the
// CPU: every instance's place and pose is a function of one shared clock,
// worked out in the vertex shader from numbers fixed when the board is built.
// A frame's whole cost on the CPU is one uniform write and seven distance
// checks, with nothing allocated.
//
// The clock only runs while the match does: it stops while the match is
// paused and under Battery saver (as City Circuit's traffic does), and under
// Reduce motion it runs at 0.4 speed, rabbits stop hopping and the comet
// stays away.
//
// Everything keeps off the path and on the island: spots are chosen beside
// the path in their own realm, well clear of it, over the realm ground, and
// clear of the scenery that stands there. sample() works out where everything
// is at a given time on the CPU, the same sums as the shaders, for
// qa/realms.js to check against the path and the play camera's line to the
// token. Ambient life is not a game event and starts from the same board on
// every phone, so it is not sent through Fx.

const LIFE_FAR = 240;      // a kind further than this from the camera is not drawn
const CLOCK_WRAP = 1200;   // the shared clock wraps here, to keep the shaders' sums precise
const CALM_RATE = 0.4;     // Reduce motion: the clock's speed
const BIRD_SIZE = 1.7;     // a bird's wingspan is 2.7

// Seeded random numbers: the same creatures in the same places on every phone.
function _rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const _keySeed = k => [...k].reduce((s, c) => s * 31 + c.charCodeAt(0), 7) >>> 0;
const TAU = Math.PI * 2;
const _fract = x => x - Math.floor(x);

// ---- Shaders ----------------------------------------------------------------
// Each material is a stock three.js material with its vertex position worked
// out from the clock. customProgramCacheKey keeps the kinds' programs apart
// (three would otherwise share one program between them all, as their
// onBeforeCompile functions read the same).

const HEAD = 'uniform float uTime;\nuniform float uCalm;\n';

const VS = {
    birds: {
        head: 'attribute vec4 aLife;\nattribute float aWing;\n',
        body: `vec3 transformed = vec3(position);
{
    float a = aLife.z + uTime * aLife.y;
    float glide = smoothstep(-0.3, 0.4, sin(uTime * 0.5 + aLife.w * 6.2831));
    float flap = sin(uTime * 9.0 + aLife.w * 31.0) * mix(0.12, 1.0, glide) * mix(1.0, 0.45, uCalm);
    transformed.y += aWing * abs(transformed.z) * flap;
    float dir = aLife.y < 0.0 ? -1.0 : 1.0;
    transformed.y -= transformed.z * 0.18 * dir;
    vec2 tng = vec2(-sin(a), cos(a)) * dir;
    vec3 q = transformed;
    transformed.x = q.x * tng.x - q.z * tng.y;
    transformed.z = q.x * tng.y + q.z * tng.x;
    transformed += vec3(cos(a) * aLife.x, sin(a * 2.0 + aLife.w * 6.2831) * 0.45, sin(a) * aLife.x);
}`,
    },
    critters: {
        head: 'attribute vec4 aLife;\nattribute float aPart;\n',
        body: `vec3 transformed = vec3(position);
{
    float rab = aLife.x;
    float isLeg = step(2.5, aPart);
    float isHead = step(0.5, aPart) * (1.0 - isLeg);
    float isEar = step(1.5, aPart) * (1.0 - isLeg);
    vec2 pv = vec2(0.5, 1.2);
    if (rab > 0.5) {
        if (isEar > 0.5) transformed.y = 1.8 + (transformed.y - 1.8) * 3.0;
        if (isLeg > 0.5) transformed.y *= 0.35;
        else { transformed.y -= 0.52; transformed.x *= 0.8; }
        if (isHead > 0.5) { transformed.y -= 0.3; transformed.x -= 0.2; }
        pv = vec2(0.2, 0.38);
    }
    float c = fract(uTime * 0.045 + aLife.y);
    float g = smoothstep(0.2, 0.3, c) * (1.0 - smoothstep(0.62, 0.72, c));
    float pitch = -g * mix(1.25, 0.6, rab);
    if (isHead > 0.5) {
        vec2 r = transformed.xy - pv;
        float cs = cos(pitch), sn = sin(pitch);
        transformed.xy = pv + vec2(r.x * cs - r.y * sn, r.x * sn + r.y * cs);
    }
    float yaw = 0.22 * sin(uTime * 0.11 + aLife.z * 6.2831);
    float cy = cos(yaw), sy = sin(yaw);
    transformed.xz = vec2(transformed.x * cy + transformed.z * sy, -transformed.x * sy + transformed.z * cy);
    float h = fract(uTime * 0.3 + aLife.z);
    transformed.y += rab * (1.0 - uCalm) * step(h, 0.1) * sin(h * 31.4159) * 0.9;
}`,
    },
    bubbles: {
        head: 'attribute vec4 aLife;\n',
        body: `vec3 transformed = vec3(position);
{
    float c = fract(uTime / aLife.y + aLife.z);
    float s = aLife.x * smoothstep(0.0, 0.75, c) * (1.0 + 0.3 * smoothstep(0.75, 0.86, c)) * (1.0 - step(0.86, c));
    transformed = transformed * s + vec3(0.0, s * 0.35, 0.0);
}`,
    },
    embers: {
        head: 'attribute vec4 aLife;\n',
        body: `vec3 transformed = vec3(position);
float lifeFade;
{
    float c = fract(uTime / aLife.y + aLife.z);
    transformed.y += c * aLife.x;
    transformed.x += sin(uTime * 1.3 + aLife.z * 40.0) * aLife.w * c;
    transformed.z += cos(uTime * 1.1 + aLife.z * 30.0) * aLife.w * c;
    lifeFade = sin(c * 3.14159);
}`,
    },
    fireflies: {
        head: 'attribute vec4 aLife;\n',
        body: `vec3 transformed = vec3(position);
float lifeFade;
{
    float a = uTime * aLife.y + aLife.z * 6.2831;
    transformed += vec3(sin(a) * aLife.x, sin(a * 1.7 + aLife.z * 9.0) * 0.4, sin(a * 0.8 + 1.3) * aLife.x);
    float b = sin(uTime * aLife.w + aLife.z * 20.0);
    lifeFade = 0.25 + 0.75 * smoothstep(0.2, 0.9, b);
}`,
    },
    mushrooms: {
        head: 'attribute float aCap;\nattribute float aLife;\nvarying float vGlow;\n',
        body: `vec3 transformed = vec3(position);
transformed.xz *= 1.0 + aCap * 0.05 * sin(uTime * 1.1 + aLife * 6.2831);`,
    },
    shards: {
        head: 'attribute vec4 aLife;\nattribute vec4 aMore;\n',
        body: `vec3 transformed = vec3(position);
if (aMore.w > 0.5) {
    float c = fract(uTime / aMore.x + aMore.y);
    float k = c / aMore.z;
    float on = (1.0 - step(1.0, k)) * (1.0 - uCalm);
    vec3 d = normalize(aLife.xyz);
    vec3 sd = normalize(cross(d, vec3(0.0, 1.0, 0.0)) + vec3(0.0001));
    vec3 up = cross(sd, d);
    float len = transformed.y < 0.0 ? 9.0 : 1.4;
    transformed = (d * transformed.y * len + sd * transformed.x * 0.45 + up * transformed.z * 0.45) * on + aLife.xyz * min(k, 1.0);
} else {
    float a = aLife.z + uTime * aLife.y;
    float sp = uTime * aMore.y + aLife.w * 6.2831;
    vec3 q = transformed * aMore.x;
    float cs = cos(sp), sn = sin(sp);
    q.xz = vec2(q.x * cs + q.z * sn, -q.x * sn + q.z * cs);
    q.yz = vec2(q.y * 0.92 - q.z * 0.39, q.y * 0.39 + q.z * 0.92);
    transformed = q + vec3(cos(a) * aLife.x, sin(a * 1.6 + aLife.w * 6.2831) * 0.8, sin(a) * aLife.x);
}`,
    },
};

function _lifeMaterial(mat, kind, U) {
    const vs = VS[kind];
    mat.onBeforeCompile = sh => {
        sh.uniforms.uTime = U.uTime;
        sh.uniforms.uCalm = U.uCalm;
        let v = HEAD + vs.head + sh.vertexShader.replace('#include <begin_vertex>', vs.body);
        if (kind === 'embers' || kind === 'fireflies') v = v.replace('gl_PointSize = size;', 'gl_PointSize = size * lifeFade;');
        if (kind === 'mushrooms') {
            v = v.replace('#include <color_vertex>', '#include <color_vertex>\n' +
                'vColor = mix(vec3(0.93, 0.88, 0.96), vColor, aCap);\n' +
                'vGlow = aCap * (0.3 + 0.7 * (0.5 + 0.5 * sin(uTime * 1.1 + aLife * 6.2831)));');
            sh.fragmentShader = 'varying float vGlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
                '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor * vGlow;');
        }
        sh.vertexShader = v;
    };
    mat.customProgramCacheKey = () => 'realm-life-' + kind;
    return mat;
}

// ---- Shapes ---------------------------------------------------------------------

// A bird seen from below: a small body and two swept wings, nose along +x,
// wings along z. aWing marks the wing vertices that flap.
function _birdGeo() {
    const nose = [0.4, 0, 0], tl = [-0.35, 0, 0.08], tr = [-0.35, 0, -0.08], belly = [-0.05, -0.08, 0];
    const tris = [[nose, tl, tr], [nose, belly, tl], [nose, tr, belly], [tl, belly, tr]];
    const wing = s => [[0.14, 0, 0.04 * s], [-0.14, 0, 0.04 * s], [-0.12, 0, 0.8 * s]];
    const pos = [], w = [];
    tris.forEach(t => t.forEach(p => { pos.push(...p); w.push(0); }));
    [wing(1), wing(-1)].forEach(t => t.forEach(p => { pos.push(...p); w.push(1); }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos.map(v => v * BIRD_SIZE), 3));
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(w, 1));
    return g;
}

// Boxes merged into one geometry, each part tagged (aPart) for the shader.
function _boxesGeo(parts) {
    const pos = [], nor = [], tag = [], idx = [];
    let base = 0;
    parts.forEach(({ s, c, rz = 0, part }) => {
        const b = new THREE.BoxGeometry(s[0], s[1], s[2]);
        if (rz) b.rotateZ(rz);
        b.translate(c[0], c[1], c[2]);
        const p = b.attributes.position, n = b.attributes.normal;
        for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); tag.push(part); }
        b.index.array.forEach(i => idx.push(i + base));
        base += p.count;
        b.dispose();
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(tag, 1));
    g.setIndex(idx);
    return g;
}

// One four-legged shape for deer and rabbits (the shader reshapes a rabbit:
// short legs, long ears). Facing +x, standing on y = 0, about 1.9 tall.
function _critterGeo() {
    return _boxesGeo([
        { s: [1.3, 0.55, 0.5], c: [0, 1.05, 0], part: 0 },                  // body
        { s: [0.1, 0.18, 0.1], c: [-0.68, 1.18, 0], part: 0 },              // tail
        ...[[0.5, 0.17], [0.5, -0.17], [-0.5, 0.17], [-0.5, -0.17]].map(([x, z]) =>
            ({ s: [0.13, 0.8, 0.13], c: [x, 0.4, z], part: 3 })),            // legs
        { s: [0.24, 0.6, 0.22], c: [0.62, 1.4, 0], rz: -0.5, part: 1 },     // neck
        { s: [0.42, 0.26, 0.24], c: [0.9, 1.68, 0], part: 1 },              // head
        { s: [0.08, 0.22, 0.12], c: [0.78, 1.9, 0.1], part: 2 },            // ears
        { s: [0.08, 0.22, 0.12], c: [0.78, 1.9, -0.1], part: 2 },
    ]);
}

// A small mushroom: a pale stem and a glowing cap (aCap marks the cap).
function _mushroomGeo() {
    const stem = new THREE.CylinderGeometry(0.11, 0.15, 0.7, 6, 1, true);
    stem.translate(0, 0.35, 0);
    const cap = new THREE.SphereGeometry(0.42, 8, 4, 0, TAU, 0, Math.PI / 2);
    cap.translate(0, 0.66, 0);
    const pos = [], nor = [], tag = [], idx = [];
    let base = 0;
    [[stem, 0], [cap, 1]].forEach(([g, t]) => {
        const p = g.attributes.position, n = g.attributes.normal;
        for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); tag.push(t); }
        g.index.array.forEach(i => idx.push(i + base));
        base += p.count;
        g.dispose();
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aCap', new THREE.Float32BufferAttribute(tag, 1));
    g.setIndex(idx);
    return g;
}

// ---- Building ---------------------------------------------------------------------

/**
 * env: {
 *   realms: [{ key, idxs }]           blocks of each realm present on this run
 *   pos(i) -> {x, y, z}               block i's centre
 *   normal(i) -> {x, z}               sideways direction at block i
 *   half(i, side) -> number           half-width of the island on that side
 *   groundAt(x, z) -> y | null        top of the island's ground, null past its edge
 *   keyOf(i) -> realm key
 *   last                              the last block
 *   obstacles: [{x, z, r}]            scenery standing on the ground
 *   landmarks: [{key, x, z, top, r}]  the realms' landmarks
 *   pools: [{x, y, z, r}]             the Ember Wastes' lava pools
 *   dot                               the soft round sprite for the points
 * }
 */
export function buildRealmLife(env) {
    const U = { uTime: { value: 0 }, uCalm: { value: 0 } };
    const group = new THREE.Group();
    group.name = 'realm-life';
    const meshes = [];      // { mesh, kind, key, sphere }
    const specs = [];       // the numbers each instance moves by, for sample()
    const P = [];
    for (let i = 0; i <= env.last; i++) { const p = env.pos(i); P.push({ x: p.x, y: p.y, z: p.z }); }

    // Distance from (x, z) to the path, and the nearest block.
    function pathDist(x, z) {
        let best = Infinity, bi = 0;
        for (let k = 1; k < P.length; k++) {
            const a = P[k - 1], b = P[k];
            const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
            const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
            if (d < best) { best = d; bi = t < 0.5 ? k - 1 : k; }
        }
        return { d: best, i: bi };
    }

    // Spots beside the path in one realm: clear of the path by `clear` all the
    // way round a circle of radius `rad`, over the ground (that circle too),
    // `edge` inside the island's edge, clear of the scenery if asked, and
    // `spacing` apart.
    function spots(key, idxs, n, o, rnd) {
        const out = [];
        const inner = idxs.filter(i => i > 0 && i < env.last);
        if (!inner.length) return out;
        for (let tries = 0; tries < n * 60 && out.length < n; tries++) {
            const i = inner[Math.floor(rnd() * inner.length)];
            const side = rnd() < 0.5 ? -1 : 1;
            const half = env.half(i, side);
            const dmax = Math.min(o.dmax ?? Infinity, half - (o.edge || 1.2) - (o.rad || 0));
            const dmin = o.dmin;
            if (dmax <= dmin) continue;
            const d = dmin + rnd() * (dmax - dmin);
            const nrm = env.normal(i);
            const x = P[i].x + nrm.x * side * d, z = P[i].z + nrm.z * side * d;
            const pd = pathDist(x, z);
            if (pd.d < dmin - 0.01 || env.keyOf(pd.i) !== key) continue;
            const gy = env.groundAt(x, z);
            if (gy === null) continue;
            if (o.rad) {
                let okRing = true;
                for (let k = 0; k < 10 && okRing; k++) {
                    const a = k / 10 * TAU, rx = x + Math.cos(a) * (o.rad + 0.5), rz = z + Math.sin(a) * (o.rad + 0.5);
                    if (env.groundAt(rx, rz) === null || pathDist(rx, rz).d < o.clear) okRing = false;
                }
                if (!okRing) continue;
            }
            if (o.obs && env.obstacles.some(b => Math.hypot(b.x - x, b.z - z) < b.r + o.obs)) continue;
            if (o.spacing && out.some(s => Math.hypot(s.x - x, s.z - z) < o.spacing)) continue;
            out.push({ x, z, y: gy, i, side, d });
        }
        return out;
    }

    function addMesh(mesh, kind, key, pts, pad) {
        // A bounding sphere round everything the kind does, so the renderer's
        // frustum test skips it when its realm is out of shot.
        let cx = 0, cy = 0, cz = 0;
        pts.forEach(p => { cx += p[0]; cy += p[1]; cz += p[2]; });
        cx /= pts.length; cy /= pts.length; cz /= pts.length;
        let r = 0;
        pts.forEach(p => { r = Math.max(r, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz)); });
        const sphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r + pad);
        mesh.geometry.boundingSphere = sphere;
        mesh.raycast = () => {};                 // never in the way of a pick or a ground probe
        mesh.castShadow = mesh.receiveShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.userData.realmLife = kind;
        group.add(mesh);
        meshes.push({ mesh, kind, key, sphere });
    }

    const col = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(),
          v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const realm = Object.fromEntries(env.realms.map(r => [r.key, r.idxs]));
    const lm = key => env.landmarks.find(l => l.key === key);

    // ---- Woods: birds and grazing animals ----
    if (realm.woods) {
        const rnd = _rng(_keySeed('woods-life'));
        const birds = [];
        const flocks = spots('woods', realm.woods, 4, { dmin: 13, dmax: 22, rad: 6.5, clear: 9, edge: 1.2, spacing: 30 }, rnd);
        const tree = lm('woods');
        // A few birds wheel above the giant tree's crown.
        if (tree) flocks.unshift({ x: tree.x, z: tree.z, y: tree.top - 0.5, tree: true, rad: Math.max(5, tree.r * 0.5) });
        flocks.forEach((f, fi) => {
            const n = f.tree ? 4 : 3;
            const speed = (fi % 2 ? -1 : 1) * (0.32 + rnd() * 0.12);
            const r = f.tree ? f.rad : 4 + rnd() * 1.5;
            const h = f.tree ? f.y + 2 : f.y + 7 + rnd() * 3;
            for (let k = 0; k < n; k++) {
                birds.push({ c: [f.x + (rnd() - 0.5) * 1.5, h + (rnd() - 0.5) * 1.2, f.z + (rnd() - 0.5) * 1.5],
                             r: r + (rnd() - 0.5) * 0.8, speed, phase: fi * 1.7 + k * 0.35, seed: rnd() });
            }
        });
        if (birds.length) {
            const mesh = new THREE.InstancedMesh(_birdGeo(),
                _lifeMaterial(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 'birds', U), birds.length);
            const life = new Float32Array(birds.length * 4), pts = [];
            birds.forEach((b, i) => {
                mesh.setMatrixAt(i, m4.makeTranslation(b.c[0], b.c[1], b.c[2]));
                mesh.setColorAt(i, col.set(rnd() < 0.2 ? 0xe7e5e4 : rnd() < 0.5 ? 0x1c1917 : 0x3f3a36));
                life.set([b.r, b.speed, b.phase, b.seed], i * 4);
                pts.push(b.c);
            });
            mesh.geometry.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 4));
            addMesh(mesh, 'birds', 'woods', pts, 8);
            specs.push({ kind: 'birds', key: 'woods', list: birds });
        }

        const herd = spots('woods', realm.woods, 14, { dmin: 8, edge: 2.6, obs: 1.4, spacing: 3.5 }, rnd);
        const animals = herd.map((s, i) => ({ ...s, rabbit: i % 7 >= 3 ? 1 : 0, yaw: rnd() * TAU, phase: rnd(), seed: rnd(),
                                             scale: 0 }));
        animals.forEach(a => { a.scale = a.rabbit ? 0.42 + rnd() * 0.08 : 0.95 + rnd() * 0.2; });
        if (animals.length) {
            const mesh = new THREE.InstancedMesh(_critterGeo(),
                _lifeMaterial(new THREE.MeshLambertMaterial(), 'critters', U), animals.length);
            const life = new Float32Array(animals.length * 4), pts = [];
            animals.forEach((a, i) => {
                q.setFromAxisAngle(up, a.yaw);
                mesh.setMatrixAt(i, m4.compose(v3.set(a.x, a.y, a.z), q, s3.setScalar(a.scale)));
                mesh.setColorAt(i, col.set(a.rabbit ? (rnd() < 0.5 ? 0x9c8f80 : 0xcfc6b8) : (rnd() < 0.5 ? 0x8a5a2e : 0x74492a)));
                life.set([a.rabbit, a.phase, a.seed, 0], i * 4);
                pts.push([a.x, a.y + 1, a.z]);
            });
            mesh.geometry.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 4));
            addMesh(mesh, 'critters', 'woods', pts, 3);
            specs.push({ kind: 'critters', key: 'woods', list: animals });
        }
    }

    // ---- Ember Wastes: bubbling lava and rising embers ----
    if (realm.ember) {
        const rnd = _rng(_keySeed('ember-life'));
        const pools = env.pools.filter(p => {
            const pd = pathDist(p.x, p.z);
            return pd.d - p.r > 5 && env.keyOf(pd.i) === 'ember';
        }).slice(0, 16);
        const bubbles = [];
        pools.forEach(p => {
            for (let k = 0; k < 3; k++) {
                const a = rnd() * TAU, rr = rnd() * p.r * 0.6;
                bubbles.push({ x: p.x + Math.cos(a) * rr, y: p.y + 0.02, z: p.z + Math.sin(a) * rr,
                               size: 0.28 + rnd() * 0.3, period: 1.8 + rnd() * 2.4, phase: rnd() });
            }
        });
        if (bubbles.length) {
            const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
                _lifeMaterial(new THREE.MeshBasicMaterial(), 'bubbles', U), bubbles.length);
            const life = new Float32Array(bubbles.length * 4), pts = [];
            bubbles.forEach((b, i) => {
                mesh.setMatrixAt(i, m4.makeTranslation(b.x, b.y, b.z));
                mesh.setColorAt(i, col.set(rnd() < 0.5 ? 0xd9310b : 0x9a1c0c));
                life.set([b.size, b.period, b.phase, 0], i * 4);
                pts.push([b.x, b.y, b.z]);
            });
            mesh.geometry.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 4));
            addMesh(mesh, 'bubbles', 'ember', pts, 2);
            specs.push({ kind: 'bubbles', key: 'ember', list: bubbles });
        }

        // Embers: up out of the volcano's crater, off the pools, and off the
        // hot ground here and there.
        const embers = [];
        const volc = lm('ember');
        if (volc) for (let k = 0; k < 34; k++) {
            const a = rnd() * TAU, rr = rnd() * 1.6;
            embers.push({ x: volc.x + Math.cos(a) * rr, y: volc.top - 0.6, z: volc.z + Math.sin(a) * rr,
                          rise: 8 + rnd() * 5, period: 3.5 + rnd() * 3, seed: rnd(), sway: 0.5 + rnd() * 0.7 });
        }
        pools.forEach(p => { for (let k = 0; k < 2; k++) {
            embers.push({ x: p.x + (rnd() - 0.5) * p.r, y: p.y + 0.1, z: p.z + (rnd() - 0.5) * p.r,
                          rise: 3 + rnd() * 3, period: 2.5 + rnd() * 2, seed: rnd(), sway: 0.3 + rnd() * 0.4 });
        } });
        spots('ember', realm.ember, 24, { dmin: 7, edge: 1.5, spacing: 2 }, rnd).forEach(s => {
            embers.push({ x: s.x, y: s.y + 0.1, z: s.z, rise: 2.5 + rnd() * 3, period: 3 + rnd() * 3, seed: rnd(), sway: 0.3 + rnd() * 0.5 });
        });
        if (embers.length) {
            const pos = new Float32Array(embers.length * 3), cl = new Float32Array(embers.length * 3), life = new Float32Array(embers.length * 4), pts = [];
            embers.forEach((e, i) => {
                pos.set([e.x, e.y, e.z], i * 3);
                col.set(rnd() < 0.5 ? 0xffa23a : 0xff5a1a); cl.set([col.r, col.g, col.b], i * 3);
                life.set([e.rise, e.period, e.seed, e.sway], i * 4);
                pts.push([e.x, e.y + e.rise / 2, e.z]);
            });
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
            g.setAttribute('aLife', new THREE.BufferAttribute(life, 4));
            const pts3 = new THREE.Points(g, _lifeMaterial(new THREE.PointsMaterial({ size: 0.55, map: env.dot, vertexColors: true,
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }), 'embers', U));
            addMesh(pts3, 'embers', 'ember', pts, 10);
            specs.push({ kind: 'embers', key: 'ember', list: embers });
        }
    }

    // ---- Fae Glade: fireflies and glowing mushrooms ----
    if (realm.fae) {
        const rnd = _rng(_keySeed('fae-life'));
        const flies = spots('fae', realm.fae, 64, { dmin: 6, edge: 1.5, rad: 1.4, clear: 5, spacing: 1.2 }, rnd).map(s => ({
            x: s.x, y: s.y + 0.6 + rnd() * 2.6, z: s.z, wander: 0.6 + rnd() * 0.8, speed: 0.35 + rnd() * 0.4,
            seed: rnd(), blink: 1.2 + rnd() * 1.6 }));
        if (flies.length) {
            const pos = new Float32Array(flies.length * 3), cl = new Float32Array(flies.length * 3), life = new Float32Array(flies.length * 4), pts = [];
            flies.forEach((f, i) => {
                pos.set([f.x, f.y, f.z], i * 3);
                col.set(rnd() < 0.7 ? 0xc8f03a : 0xf05ad8); cl.set([col.r, col.g, col.b], i * 3);
                life.set([f.wander, f.speed, f.seed, f.blink], i * 4);
                pts.push([f.x, f.y, f.z]);
            });
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
            g.setAttribute('aLife', new THREE.BufferAttribute(life, 4));
            const pts3 = new THREE.Points(g, _lifeMaterial(new THREE.PointsMaterial({ size: 0.45, map: env.dot, vertexColors: true,
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }), 'fireflies', U));
            addMesh(pts3, 'fireflies', 'fae', pts, 3);
            specs.push({ kind: 'fireflies', key: 'fae', list: flies });
        }

        const shrooms = [];
        spots('fae', realm.fae, 10, { dmin: 7, edge: 2.4, obs: 1.2, spacing: 7 }, rnd).forEach(c => {
            const n = 3 + Math.floor(rnd() * 3);
            const glow = [0xd946ef, 0xc084fc, 0xf472b6, 0x8b5cf6, 0x67e8f9][Math.floor(rnd() * 5)];
            for (let k = 0; k < n; k++) {
                const a = rnd() * TAU, rr = k ? 0.5 + rnd() * 0.9 : 0;
                const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr;
                const gy = env.groundAt(x, z);
                if (gy === null || pathDist(x, z).d < 6.5) continue;
                shrooms.push({ x, y: gy, z, scale: k ? 0.55 + rnd() * 0.4 : 1.1 + rnd() * 0.3, yaw: rnd() * TAU, seed: rnd(), glow });
            }
        });
        if (shrooms.length) {
            const mesh = new THREE.InstancedMesh(_mushroomGeo(),
                _lifeMaterial(new THREE.MeshLambertMaterial(), 'mushrooms', U), shrooms.length);
            const life = new Float32Array(shrooms.length), pts = [];
            shrooms.forEach((m, i) => {
                q.setFromAxisAngle(up, m.yaw);
                mesh.setMatrixAt(i, m4.compose(v3.set(m.x, m.y, m.z), q, s3.setScalar(m.scale)));
                mesh.setColorAt(i, col.set(m.glow));
                life[i] = m.seed;
                pts.push([m.x, m.y + 0.5, m.z]);
            });
            mesh.geometry.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 1));
            addMesh(mesh, 'mushrooms', 'fae', pts, 2);
            specs.push({ kind: 'mushrooms', key: 'fae', list: shrooms });
        }
    }

    // ---- The Void: drifting shards and the odd comet ----
    if (realm.void) {
        const rnd = _rng(_keySeed('void-life'));
        const shards = spots('void', realm.void, 22, { dmin: 10, edge: 1.5, rad: 3, clear: 8, spacing: 5 }, rnd).map(s => ({
            c: [s.x, s.y + 3.5 + rnd() * 4.5, s.z], r: 1.5 + rnd() * 1.5, speed: (rnd() < 0.5 ? -1 : 1) * (0.08 + rnd() * 0.1),
            phase: rnd() * TAU, seed: rnd(), size: 0.25 + rnd() * 0.35, spin: 0.2 + rnd() * 0.5 }));
        // Comets fall past the island's edge, never over it: one at a time,
        // from a few places along the realm, each every 4 x 13 s.
        const comets = [];
        const inner = realm.void.filter(i => i > 0 && i < env.last);
        const N_COMET = 3, PERIOD = 13 * N_COMET;
        // Each candidate's whole fall is checked: never over any ground, never
        // nearer the path than 15.
        for (let c = 0; c < 24 && comets.length < N_COMET && inner.length; c++) {
            const i = inner[Math.floor(_fract((c * 0.618) + 0.1) * inner.length)];
            const side = c % 2 ? 1 : -1;
            const nrm = env.normal(i);
            const a = P[Math.max(0, i - 1)], b = P[Math.min(env.last, i + 1)];
            let tx = b.x - a.x, tz = b.z - a.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
            const out = env.half(i, side) + 7;
            const sx = P[i].x + nrm.x * side * out - tx * 14, sz = P[i].z + nrm.z * side * out - tz * 14;
            const tr = [tx * 30 + nrm.x * side * 8, -50, tz * 30 + nrm.z * side * 8];
            let clearFall = true;
            for (let k = 0; k <= 12 && clearFall; k++) {
                const x = sx + tr[0] * k / 12, z = sz + tr[2] * k / 12;
                if (env.groundAt(x, z) !== null || pathDist(x, z).d < 15) clearFall = false;
            }
            if (!clearFall) continue;
            const n = comets.length;
            comets.push({ s: [sx, P[i].y + 20, sz], travel: tr, period: PERIOD, phase: n / N_COMET + 0.05, share: 2.4 / PERIOD });
        }
        const total = shards.length + comets.length;
        if (total) {
            const geo = new THREE.OctahedronGeometry(1, 0);
            const mesh = new THREE.InstancedMesh(geo, _lifeMaterial(new THREE.MeshBasicMaterial(), 'shards', U), total);
            const life = new Float32Array(total * 4), more = new Float32Array(total * 4), pts = [];
            shards.forEach((s, i) => {
                mesh.setMatrixAt(i, m4.makeTranslation(s.c[0], s.c[1], s.c[2]));
                mesh.setColorAt(i, col.set([0x60a5fa, 0x93c5fd, 0xa855f7, 0x22d3ee][Math.floor(rnd() * 4)]));
                life.set([s.r, s.speed, s.phase, s.seed], i * 4);
                more.set([s.size, s.spin, 0, 0], i * 4);
                pts.push(s.c);
            });
            comets.forEach((c, k) => {
                const i = shards.length + k;
                mesh.setMatrixAt(i, m4.makeTranslation(c.s[0], c.s[1], c.s[2]));
                mesh.setColorAt(i, col.set(0xe0f2ff));
                life.set([c.travel[0], c.travel[1], c.travel[2], 0], i * 4);
                more.set([c.period, c.phase, c.share, 1], i * 4);
                pts.push(c.s, [c.s[0] + c.travel[0], c.s[1] + c.travel[1], c.s[2] + c.travel[2]]);
            });
            geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 4));
            geo.setAttribute('aMore', new THREE.InstancedBufferAttribute(more, 4));
            addMesh(mesh, 'shards', 'void', pts, 12);
            specs.push({ kind: 'shards', key: 'void', list: shards });
            specs.push({ kind: 'comets', key: 'void', list: comets });
        }
    }

    meshes.forEach(m => { m.mesh.updateMatrix(); if (m.mesh.isInstancedMesh) { m.mesh.instanceMatrix.needsUpdate = true; if (m.mesh.instanceColor) m.mesh.instanceColor.needsUpdate = true; } });

    let clock = 0;
    const life = {
        group, uniforms: U,
        get time() { return clock; },
        drawCalls: meshes.length,
        counts() { const o = {}; specs.forEach(s => { o[s.kind] = s.list.length; }); return o; },
        visibleKinds() { return meshes.filter(m => m.mesh.visible).map(m => m.kind); },
        // dt is 0 while the match is paused or Battery saver is on: the clock
        // stands still and everything holds its pose.
        tick(dt, calm, cam) {
            U.uCalm.value = calm ? 1 : 0;
            if (dt) {
                clock += dt * (calm ? CALM_RATE : 1);
                if (clock > CLOCK_WRAP) clock -= CLOCK_WRAP;
                U.uTime.value = clock;
            }
            if (cam) for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                m.mesh.visible = cam.distanceTo(m.sphere.center) - m.sphere.radius < LIFE_FAR;
            }
        },
        // Where everything is at clock time t (the shaders' sums, on the CPU),
        // for QA: [{ kind, key, x, y, z, r }], r a rough size.
        sample(t, calm = false) {
            const out = [];
            specs.forEach(({ kind, key, list }) => list.forEach(e => {
                if (kind === 'birds') {
                    const a = e.phase + t * e.speed;
                    out.push({ kind, key, x: e.c[0] + Math.cos(a) * e.r, y: e.c[1] + Math.sin(a * 2 + e.seed * TAU) * 0.45, z: e.c[2] + Math.sin(a) * e.r, r: 0.8 * BIRD_SIZE });
                } else if (kind === 'critters') {
                    const h = _fract(t * 0.3 + e.seed);
                    const hop = e.rabbit && !calm && h <= 0.1 ? Math.sin(h * 31.4159) * 0.9 * e.scale : 0;
                    out.push({ kind, key, x: e.x, y: e.y + (e.rabbit ? 0.4 : 1.0) * e.scale + hop, z: e.z, r: (e.rabbit ? 0.5 : 1.1) * e.scale });
                } else if (kind === 'bubbles') {
                    out.push({ kind, key, x: e.x, y: e.y, z: e.z, r: e.size * 1.3 });
                } else if (kind === 'embers') {
                    const c = _fract(t / e.period + e.seed);
                    out.push({ kind, key, x: e.x + Math.sin(t * 1.3 + e.seed * 40) * e.sway * c, y: e.y + c * e.rise,
                               z: e.z + Math.cos(t * 1.1 + e.seed * 30) * e.sway * c, r: 0.3 });
                } else if (kind === 'fireflies') {
                    const a = t * e.speed + e.seed * TAU;
                    out.push({ kind, key, x: e.x + Math.sin(a) * e.wander, y: e.y + Math.sin(a * 1.7 + e.seed * 9) * 0.4,
                               z: e.z + Math.sin(a * 0.8 + 1.3) * e.wander, r: 0.25 });
                } else if (kind === 'mushrooms') {
                    out.push({ kind, key, x: e.x, y: e.y + 0.6 * e.scale, z: e.z, r: 0.45 * e.scale });
                } else if (kind === 'shards') {
                    const a = e.phase + t * e.speed;
                    out.push({ kind, key, x: e.c[0] + Math.cos(a) * e.r, y: e.c[1] + Math.sin(a * 1.6 + e.seed * TAU) * 0.8, z: e.c[2] + Math.sin(a) * e.r, r: e.size });
                } else if (kind === 'comets') {
                    const c = _fract(t / e.period + e.phase), k = c / e.share;
                    if (k >= 1 || calm) return;
                    out.push({ kind, key, x: e.s[0] + e.travel[0] * k, y: e.s[1] + e.travel[1] * k, z: e.s[2] + e.travel[2] * k, r: 1, on: true });
                }
            }));
            return out;
        },
        dispose() {
            meshes.forEach(({ mesh }) => { mesh.geometry.dispose(); mesh.material.dispose(); });
            if (group.parent) group.parent.remove(group);
        },
    };
    return life;
}

// The fraction of the clock's speed under Reduce motion, for QA.
export const REALM_LIFE_CALM_RATE = CALM_RATE;