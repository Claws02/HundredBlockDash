// ============================================================
// HOUSE RULES ROW — on the existing map-select screen
// ============================================================
// One row of preset chips under the match-length picker, and one line saying
// what the selected preset does. No screen, no modal, no extra step: LET'S GO
// is still the next tap. Presets that need something the board doesn't have
// (Bounty Focus on the Dash) are left off that board's row. Rows and flags:
// src/config/HouseRules.js.
// ============================================================

import { rulesFor, houseRule } from '../config/HouseRules.js';

let _onPick = null;

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/**
 * Draw the row for a board. `has(feature)` is the board's feature test,
 * `selected` the current preset id, `onPick(id)` runs on a tap. Returns the id
 * actually shown as selected (the default when `selected` doesn't fit the board).
 */
export function render({ has, selected, onPick }) {
    _onPick = onPick || _onPick;
    const box = document.getElementById('house-rules-select');
    if (!box) return selected;
    const rules = rulesFor(has);
    const sel = rules.some(r => r.id === selected) ? selected : rules[0].id;
    box.style.display = 'block';
    const chips = box.querySelector('.hr-chips');
    chips.innerHTML = rules.map(r =>
        `<button type="button" class="diff-chip hr-chip bfont${r.id === sel ? ' sel' : ''}" data-house-rule="${r.id}" aria-pressed="${r.id === sel}">` +
        `<span class="hr-ic">${r.icon}</span>${_esc(r.name.toUpperCase())}</button>`).join('');
    box.querySelector('.hr-desc').textContent = houseRule(sel).desc;
    if (!box.dataset.wired) {
        box.dataset.wired = '1';
        chips.addEventListener('click', e => {
            const b = e.target.closest('[data-house-rule]');
            if (!b || !_onPick) return;
            _onPick(b.dataset.houseRule);
        });
    }
    return sel;
}
