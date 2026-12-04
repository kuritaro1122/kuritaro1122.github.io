// KuriTaro Lab — small interactions (filter, lightbox, slide viewer, reveal)
(() => {
  document.documentElement.classList.add("js");

  // iso cube icons
  const CUBE = '<svg viewBox="0 0 22 24" aria-hidden="true"><path d="M11 0 22 6 11 12 0 6Z" fill="var(--t)"/><path d="M0 6 11 12V24L0 18Z" fill="var(--l)"/><path d="M22 6 11 12V24L22 18Z" fill="var(--r)"/></svg>';
  document.querySelectorAll(".cube:empty").forEach((el) => { el.innerHTML = CUBE; });
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 20);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // ---- works filter ----
  const buttons = document.querySelectorAll(".filters button");
  const cards = document.querySelectorAll(".works .card");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.filter;
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      cards.forEach((c) => {
        c.hidden = f !== "all" && !c.dataset.tags.split(" ").includes(f);
      });
    });
  });

  // ---- dialog (image / slides / video) ----
  const dlg = document.getElementById("viewer");
  const title = dlg.querySelector(".dialog__title");
  const body = dlg.querySelector(".dialog__content");
  const open = (label, node) => {
    title.textContent = label;
    body.replaceChildren(node);
    dlg.showModal();
  };
  dlg.querySelector(".dialog__close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => body.replaceChildren());

  document.querySelectorAll("[data-zoom]").forEach((el) => {
    el.addEventListener("click", () => {
      const img = new Image();
      img.src = el.dataset.zoom;
      img.alt = el.dataset.title || "";
      open(el.dataset.title || "", img);
    });
  });

  document.querySelectorAll("[data-embed]").forEach((el) => {
    el.addEventListener("click", () => {
      const f = document.createElement("iframe");
      f.src = el.dataset.embed;
      f.allowFullscreen = true;
      f.allow = "autoplay; encrypted-media; picture-in-picture";
      open(el.dataset.title || "", f);
    });
  });

  // ---- reveal on scroll ----
  const io = new IntersectionObserver(
    (entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
    }),
    { rootMargin: "0px 0px -10% 0px" }
  );
  document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

  document.getElementById("year").textContent = new Date().getFullYear();
})();
