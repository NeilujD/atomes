// The glows of src/styles/glow.css move without end. Far off the screen they
// stop and are not drawn (`data-glow-away` on their box): on an Android phone,
// layers that never stopped kept the graphics busy, and a fast scroll down the
// Series page showed rows of spines not drawn yet. The box of a glow is the
// `.glow` of the blobs, or the stage that holds a halo and its rings. Islands
// draw theirs later: new ones are found as they come.

// Half a screen of room on each side: a halo or a blob spreads past its box,
// and starts again before it shows.
const room = '50% 0px';

export function stopGlowsAway(): void {
  const watched = new WeakSet<Element>();
  const away = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) target.toggleAttribute('data-glow-away', !isIntersecting);
    },
    { rootMargin: room },
  );
  const watch = (part: Element) => {
    const box = part.classList.contains('glow') ? part : part.parentElement;
    if (!box || watched.has(box)) return;
    watched.add(box);
    away.observe(box);
  };
  const find = (from: Element | Document) => from.querySelectorAll('.glow, .glow-halo').forEach(watch);

  find(document);
  new MutationObserver((changes) => {
    for (const { addedNodes } of changes) {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('.glow, .glow-halo')) watch(node);
        find(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
