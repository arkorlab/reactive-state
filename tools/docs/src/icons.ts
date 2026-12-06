/**
 * The site's icons, drawn inline as SVG in the stroke style of the design system's icon set: 24 by
 * 24, a 2-pixel stroke of the text's own colour, so each takes the colour and the size of what it
 * stands in. Every icon is decorative; the control around it carries its name.
 */

function icon(body: string, variant = 'icon'): string {
  return `<svg class="${variant}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** A small glyph for the row of agents a prompt card shows: one tile, one mark in it. */
function agentTile(body: string): string {
  return `<span class="agent">${icon(body, 'agent-icon')}</span>`;
}

export const ICONS = {
  arrow: icon('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>'),
  arrowLeft: icon('<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>'),
  check: icon('<path d="M20 6 9 17l-5-5"/>'),
  chevronDown: icon('<path d="m6 9 6 6 6-6"/>'),
  chevronRight: icon('<path d="m9 6 6 6-6 6"/>'),
  copy: icon(
    '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>',
  ),
  edit: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  external: icon(
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  ),
  file: icon(
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/>',
  ),
  github: icon(
    '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  ),
  info: icon('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
  link: icon(
    '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  ),
  menu: icon('<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>'),
  message: icon('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>'),
  moon: icon('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
  octagon: icon(
    '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9Z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  ),
  search: icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  sparkle: icon(
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
  ),
  sun: icon(
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.9 4.9 1.4 1.4"/><path d="m17.7 17.7 1.4 1.4"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.3 17.7-1.4 1.4"/><path d="m19.1 4.9-1.4 1.4"/>',
  ),
  triangle: icon(
    '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  ),
  x: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  /**
   * The row of agents a prompt card shows: a terminal, an editor and a chat, for the kinds of
   * coding agent a prompt is pasted into. No product's mark: the prompt is for any of them.
   */
  agents: [
    agentTile('<path d="m5 8 4 4-4 4"/><path d="M12 17h7"/>'),
    agentTile('<path d="m9 7-5 5 5 5"/><path d="m15 7 5 5-5 5"/>'),
    agentTile('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>'),
    agentTile('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/>'),
  ].join(''),
} as const;

/** The site's mark: two nodes and the link between them, a state and the pages that show it. */
export const LOGO =
  '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="8" fill="currentColor"/><circle cx="11" cy="16" r="4" fill="none" stroke="var(--logo-ink)" stroke-width="2.5"/><circle cx="22" cy="10" r="2.5" fill="var(--logo-ink)"/><circle cx="22" cy="22" r="2.5" fill="var(--logo-ink)"/><path d="M14.5 14 19.6 11.3M14.5 18l5.1 2.7" stroke="var(--logo-ink)" stroke-width="2" stroke-linecap="round"/></svg>';
