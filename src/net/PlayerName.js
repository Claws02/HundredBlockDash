// Player names that came over the network.
//
// A name typed on another phone reaches this one through the lobby roster
// (NetSession), the seat list at the start (NetGame) and every snapshot
// (NetSync). Several HUD rows and modals build their markup with innerHTML
// and drop the name straight in, so a name like `<b>Dad` would restyle them
// and a crafted one could run script. Cleaning the name where it arrives
// covers every place it is shown later, including ones written after this.
export const NAME_MAX = 14;

/** A remote name as plain text: no markup characters, no control
 *  characters, trimmed, at most NAME_MAX long. Empty becomes `fallback`. */
export function cleanName(raw, fallback = 'Player') {
    const s = String(raw == null ? '' : raw)
        .replace(/[\u0000-\u001f\u007f<>&"'`]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NAME_MAX)
        .trim();
    return s || fallback;
}
