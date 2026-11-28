// Option checking: unknown option names throw with a suggestion, instead of being silently ignored. A typo like
// `colour` or `postion` otherwise does nothing and leaves no clue (the most common way an AI agent, or a person
// writing plain JS, loses time with a library).

/** Every key of T, checked at compile time: a missing key or a key T doesn't have is a type error. */
type Exact<T, K extends readonly string[]> = [Exclude<keyof T & string, K[number]>] extends [never] ? K : { missing: Exclude<keyof T & string, K[number]> };

/** `keysOf<MeshProps>()(['geometry', …])`: the option names of T, kept in sync with the type by the compiler. */
export const keysOf = <T>() => <const K extends readonly (keyof T & string)[]>(keys: K & Exact<T, K>): ReadonlySet<string> => new Set(keys);

/** Option sets by the call they belong to, to say "this belongs to standard()" when it's passed to mesh(). */
const registry = new Map<string, ReadonlySet<string>>();

/** Register `keys` as the options of `what` (e.g. 'standard()') and return them. */
export function optionSet(what: string, keys: ReadonlySet<string>): ReadonlySet<string> {
  registry.set(what, keys);
  return keys;
}

/** Common alternative spellings and names from other libraries. */
const SYNONYMS: Record<string, string> = {
  colour: 'color', colours: 'colors', pos: 'position', rot: 'rotation', size: 'scale', fieldOfView: 'fov',
  roughnes: 'roughness', metallic: 'metalness', metalic: 'metalness', emission: 'emissive', emissiveColor: 'emissive',
  texture: 'map', albedo: 'color', baseColor: 'color', alpha: 'opacity', doubleSided: 'side',
  shadow: 'castShadow', shadows: 'castShadow', castShadows: 'castShadow', receiveShadows: 'receiveShadow',
  lookAt: 'target', onclick: 'onClick', onHover: 'onPointerEnter', onPointerOver: 'onPointerEnter', onPointerOut: 'onPointerLeave',
  linewidth: 'width', lineWidth: 'width', pointSize: 'size', strength: 'intensity', power: 'intensity', distance: 'range',
};

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** The closest valid option name, if one is close enough to be a likely typo. */
export function suggestOption(key: string, allowed: ReadonlySet<string>): string | null {
  const syn = SYNONYMS[key];
  if (syn && allowed.has(syn)) return syn;
  const lower = key.toLowerCase();
  let best: string | null = null, bestD = Infinity;
  for (const k of allowed) {
    if (k.toLowerCase() === lower) return k;
    const d = editDistance(lower, k.toLowerCase());
    if (d < bestD) { bestD = d; best = k; }
  }
  return best !== null && bestD <= (key.length <= 4 ? 1 : 2) ? best : null;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * Throw if a plain options object has a key `allowed` doesn't. Non-objects (true, a colour string, a Color, an
 * array) pass through untouched, so call it wherever an option may be an object.
 */
export function checkOptions(what: string, value: unknown, allowed: ReadonlySet<string>): void {
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) continue;
    let msg = `[lucent] ${what} has no option "${key}".`;
    const near = suggestOption(key, allowed);
    if (near) msg += ` Did you mean "${near}"?`;
    else {
      const owners = [...registry].filter(([w, keys]) => w !== what && keys.has(key)).map(([w]) => w);
      const materials = owners.filter((o) => o === 'standard()' || o === 'unlit()');
      if (allowed.has('material') && materials.length) {
        msg += ` "${key}" is a material option (${materials.join(' / ')}): put it in the material, e.g. material: ${materials[0].slice(0, -2)}({ ${key}: … }).`;
      } else if (owners.length) {
        msg += ` "${key}" is an option of ${owners.slice(0, 3).join(' / ')}.`;
      }
    }
    throw new Error(`${msg} Options: ${[...allowed].join(', ')}.`);
  }
}
