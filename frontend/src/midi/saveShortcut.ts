// Handle project save before view-specific shortcuts. Keep native editing in
// fields with text or an uncommitted value (including the tempo dialog).
export function handleSaveShortcut(event: KeyboardEvent, disabled: boolean, save: () => void) {
  if (event.code !== "KeyS" || !(event.ctrlKey || event.metaKey) ||
      event.isComposing || event.defaultPrevented) return false;
  const target = event.target as HTMLElement;
  if (target.isContentEditable || target.closest(".msTempo, textarea, select")) return false;
  if (target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range") return false;

  event.preventDefault();
  if (!disabled && !event.repeat) save();
  return true;
}
