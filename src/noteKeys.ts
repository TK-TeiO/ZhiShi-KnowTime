// WebView may deliver the confirmation keystroke outside the reported
// composition interval. 229 is the legacy IME processing key.
export function imeKey(event:Pick<KeyboardEvent,"isComposing"|"keyCode">){
  return event.isComposing || event.keyCode===229;
}
