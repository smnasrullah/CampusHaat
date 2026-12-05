/** One page-scroll lock shared by every overlay (Modal, Sheet). Counted, so a dialog opened from inside a sheet does
 *  not unlock the page when it closes while the sheet is still open. */
let holders = 0;

export function lockScroll(): () => void {
  holders += 1;
  document.documentElement.classList.add('modal-open');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders === 0) document.documentElement.classList.remove('modal-open');
  };
}
