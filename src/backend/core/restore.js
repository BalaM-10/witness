/**
 * Puts damaged description text back, one damage item at a time.
 * Anything added after the agent's change (by the agent or by people) is kept.
 */
import { topBlocks, blockKey, docFromBlocks } from './adf.js';

export function restoreBlock(currentDoc, item) {
  const blocks = topBlocks(currentDoc);
  if (item.kind === 'overwritten') {
    const target = blockKey(item.afterBlock);
    const at = blocks.findIndex((b) => blockKey(b) === target);
    if (at === -1) return { doc: null, reason: 'The changed text has been edited again since, so it was not replaced automatically.' };
    blocks.splice(at, 1, item.beforeBlock);
    return { doc: docFromBlocks(blocks), reason: null };
  }
  if (item.kind === 'removed') {
    const position = Math.min(item.index, blocks.length);
    blocks.splice(position, 0, item.beforeBlock);
    return { doc: docFromBlocks(blocks), reason: null };
  }
  return { doc: null, reason: 'This item cannot be restored from the description.' };
}
