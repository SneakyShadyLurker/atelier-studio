/**
 * Safari's engine on iPhone and iPad, the only one that knows
 * `-webkit-touch-callout`. For what that platform alone does (its browser bars
 * take the page's colours, its share sheet leads to Photos), never for layout
 * or input, which ask the width and the touch gate.
 */
export function isIosWebKit(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');
}
