// Flags item-cards whose title is actually truncated with .title-elided, so
// the full-title tooltip only appears when it has something extra to show.
// ResizeObserver re-checks on layout changes (viewport resize, webfont swap).
document.querySelectorAll(".item-card").forEach((card) => {
  const title = card.querySelector("h4");
  if (!title) return;

  const sync = () => card.classList.toggle("title-elided", title.scrollWidth > title.clientWidth);
  sync();
  new ResizeObserver(sync).observe(title);
});
