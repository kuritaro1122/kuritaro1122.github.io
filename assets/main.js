// KuriTaro Lab — small interactions (filter, lightbox, screenshot gallery, slide viewer, reveal)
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

  // ---- work screenshots: hover slideshow + gallery ----
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // shots are local file names, or full Steam screenshot URLs (1920x1080 with a 600x338 thumb)
  const isUrl = (f) => /^https?:/.test(f);
  const thumbOf = (f) => isUrl(f) ? f.replace(".1920x1080.", ".600x338.") : "images/thumbs/" + f.replace(/\.[^.]+$/, ".jpg");
  const fullOf = (f) => isUrl(f) ? f : "images/" + f;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  let galleryKeys = null;
  dlg.addEventListener("keydown", (e) => { if (galleryKeys) galleryKeys(e); });
  dlg.addEventListener("close", () => { galleryKeys = null; });

  const openGallery = (name, shots, start) => {
    const n = shots.length;
    const wrap = el("div", "gallery");
    const stage = el("div", "gallery__stage");
    const big = new Image();
    big.alt = name;
    const prev = el("button", "gallery__nav gallery__nav--prev", "◀");
    const next = el("button", "gallery__nav gallery__nav--next", "▶");
    prev.type = next.type = "button";
    prev.setAttribute("aria-label", "前の画像");
    next.setAttribute("aria-label", "次の画像");
    stage.append(big, prev, next);
    const strip = el("div", "gallery__strip");
    const tiles = shots.map((f, i) => {
      const b = el("button");
      b.type = "button";
      b.setAttribute("aria-label", `${name} ${i + 1} / ${n}`);
      const t = new Image();
      t.src = thumbOf(f);
      t.alt = "";
      b.append(t);
      b.addEventListener("click", () => go(i));
      strip.append(b);
      return b;
    });
    wrap.append(stage, strip);
    let i = 0;
    const go = (k) => {
      i = (k + n) % n;
      big.src = fullOf(shots[i]);
      title.textContent = `${name}  ${i + 1} / ${n}`;
      tiles.forEach((b, j) => b.setAttribute("aria-current", String(j === i)));
      tiles[i].scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    prev.addEventListener("click", () => go(i - 1));
    next.addEventListener("click", () => go(i + 1));
    open(name, wrap);
    galleryKeys = (e) => {
      if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1); }
      if (e.key === "ArrowRight") { e.preventDefault(); go(i + 1); }
    };
    go(start);
  };

  document.querySelectorAll(".card__img[data-shots], .feature__media[data-shots]").forEach((box) => {
    const shots = box.dataset.shots.trim().split(/\s+/);
    const card = box.closest(".card, .feature");
    const large = box.classList.contains("feature__media"); // big box: show full-size images
    const name = card.querySelector("h3").textContent.trim();
    const imgs = [box.querySelector("img")];
    const dots = el("div", "card__dots");
    let cur = 0;
    let timer = 0;
    const loadAll = () => {
      if (imgs.length > 1) return;
      shots.slice(1).forEach((f) => {
        const im = new Image();
        im.src = large ? fullOf(f) : thumbOf(f);
        im.alt = "";
        im.decoding = "async";
        box.insertBefore(im, dots);
        imgs.push(im);
      });
    };
    const show = (k) => {
      cur = (k + shots.length) % shots.length;
      imgs.forEach((im, j) => im.classList.toggle("on", j === cur));
      [...dots.children].forEach((d, j) => d.setAttribute("aria-current", String(j === cur)));
    };
    const stop = () => { clearTimeout(timer); timer = 0; };
    const step = (delay) => { timer = setTimeout(() => { show(cur + 1); step(2600); }, delay); };
    shots.forEach((_, i) => {
      const d = el("button");
      d.type = "button";
      d.setAttribute("aria-label", `${name} ${i + 1} / ${shots.length}`);
      d.addEventListener("click", (e) => { e.stopPropagation(); stop(); loadAll(); show(i); });
      dots.append(d);
    });
    box.append(dots);
    show(0);

    box.tabIndex = 0;
    box.setAttribute("role", "button");
    box.setAttribute("aria-label", `${name} のスクリーンショットを見る（${shots.length}枚）`);
    box.addEventListener("click", () => openGallery(name, shots, cur));
    box.addEventListener("keydown", (e) => {
      if (e.target === box && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openGallery(name, shots, cur); }
    });
    card.addEventListener("mouseenter", () => {
      loadAll();
      if (reduceMotion) return;
      stop();
      step(500);
    });
    card.addEventListener("mouseleave", () => { stop(); show(0); });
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
