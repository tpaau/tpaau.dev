document.querySelectorAll(".item-card").forEach((card) => {
  const title = card.querySelector("h4");
  if (!title) return;

  const sync = () => card.classList.toggle("title-elided", title.scrollWidth > title.clientWidth);
  sync();
  new ResizeObserver(sync).observe(title);
});
