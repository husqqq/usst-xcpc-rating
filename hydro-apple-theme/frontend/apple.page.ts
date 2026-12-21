// Note: apple.css is injected synchronously in <head> via Nginx sub_filter (/usstoj-apple.css)
// to eliminate any Flash of Unstyled Content (FOUC) while remaining 100% upgrade-safe.

// Upgrade-safe Apple UX & USSTOJ branding enhancement (zero core template overrides).
(() => {
  if (typeof document === 'undefined') return;

  const enhanceNavbar = () => {
    const secondary = document.querySelector<HTMLOListElement>('.nav__list--secondary');
    if (secondary) {
      // Remove top-navbar Language switcher (still accessible from footer)
      secondary.querySelectorAll<HTMLLIElement>(':scope > .nav__list-item').forEach((li) => {
        if (li.querySelector('.icon-global')) {
          li.classList.add('usstoj-hide-lang');
          li.style.display = 'none';
        }
      });

      const domainImgs = secondary.querySelectorAll<HTMLImageElement>('img.user-profile-avatar');
      domainImgs.forEach((img) => {
        if (!img.getAttribute('src') || img.src.includes('gravatar.com/avatar/d41d8cd98f00b204e9800998ecf8427e')) {
          img.src = '/usstoj-icon.png';
        }
      });

      // Guest view (no domain switcher avatar): show crisp USST globe mark on top-right
      if (domainImgs.length === 0 && !secondary.querySelector('.usstoj-nav-badge')) {
        const li = document.createElement('li');
        li.className = 'nav__list-item';
        const a = document.createElement('a');
        a.href = '/';
        a.className = 'nav__item usstoj-nav-badge';
        a.title = 'USSTOJ';
        a.style.padding = '0 10px';
        const img = document.createElement('img');
        img.src = '/usstoj-icon.png';
        img.alt = 'USSTOJ';
        img.width = 26;
        img.height = 26;
        img.style.objectFit = 'contain';
        img.style.display = 'block';
        a.appendChild(img);
        li.appendChild(a);
        secondary.appendChild(li);
      }
    }

    // Ensure empty "More" overflow trigger stays hidden if it has no child menu items
    const syncMoreVisibility = () => {
      const moreTrigger = document.querySelector<HTMLLIElement>('.nav__list--main > .nav_more');
      const moreMenu = document.querySelector<HTMLOListElement>('#menu-nav-more');
      if (moreTrigger && moreMenu && moreMenu.children.length === 0) {
        moreTrigger.style.display = 'none';
      }
    };
    syncMoreVisibility();
    window.setTimeout(syncMoreVisibility, 150);
    window.setTimeout(syncMoreVisibility, 800);
  };

  const enhanceAuthPages = () => {
    const page = document.documentElement.dataset.page || '';
    if (!['user_login', 'user_register', 'user_register_with_code', 'user_lostpass', 'user_lostpass_with_code'].includes(page)) return;
    const box = document.querySelector<HTMLDivElement>('.immersive--content');
    if (!box) return;

    // Strip inline white color on checkbox labels designed for Hydro's old dark background
    box.querySelectorAll<HTMLElement>('[style*="color:#fff"], [style*="color: #fff"]').forEach((el) => {
      el.style.removeProperty('color');
    });

    if (!box.querySelector('.ap-auth-brand')) {
      const brand = document.createElement('div');
      brand.className = 'ap-auth-brand';
      brand.innerHTML = `<img src="/usstoj-icon.png" alt="USSTOJ" />`;
      box.insertBefore(brand, box.firstChild);
    }
  };

  const enhanceHomepage = () => {
    if (document.documentElement.dataset.page !== 'homepage') return;
    if (document.querySelector('.ap-hero-wrap')) return;

    const mainRow = document.querySelector<HTMLDivElement>('.main > .row');
    if (!mainRow) return;

    const heroWrap = document.createElement('div');
    heroWrap.className = 'columns ap-hero-wrap';
    heroWrap.innerHTML = `
      <section class="ap-hero">
        <div class="ap-hero__content">
          <div class="ap-hero__eyebrow">
            <span class="ap-hero__dot"></span>
            USST XCPC Training Team · Online Judge
          </div>
          <h1 class="ap-hero__title"><span>USSTOJ</span> 在线评测平台</h1>
          <p class="ap-hero__subtitle">
            上海理工大学 XCPC 集训队校内评测与算法训练系统。支持传统题、Special Judge、Subtask 与交互题评测，与集训队 Rating 系统深度联动。
          </p>
          <div class="ap-hero__actions">
            <a class="ap-btn ap-btn--primary" href="/p">进入题库 →</a>
            <a class="ap-btn ap-btn--dark" href="/contest">校内比赛</a>
            <a class="ap-btn ap-btn--ghost" href="/training">训练计划</a>
            <a class="ap-btn ap-btn--ghost" href="/record">实时评测</a>
          </div>
        </div>
        <div class="ap-hero__visual">
          <img src="/usstoj-icon.png" alt="USSTOJ Logo" />
        </div>
      </section>
      <div class="ap-bento-grid">
        <a class="ap-bento-card" href="/p">
          <div class="ap-bento-card__icon ap-bento-card__icon--blue">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
          </div>
          <div>
            <div class="ap-bento-card__title">题库 Problemset</div>
            <div class="ap-bento-card__desc">浏览校内题库与专题训练</div>
          </div>
        </a>
        <a class="ap-bento-card" href="/contest">
          <div class="ap-bento-card__icon ap-bento-card__icon--emerald">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>
          </div>
          <div>
            <div class="ap-bento-card__title">比赛 Contests</div>
            <div class="ap-bento-card__desc">集训队周赛、选拔赛与模拟赛</div>
          </div>
        </a>
        <a class="ap-bento-card" href="/training">
          <div class="ap-bento-card__icon ap-bento-card__icon--indigo">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>
          </div>
          <div>
            <div class="ap-bento-card__title">训练 Training</div>
            <div class="ap-bento-card__desc">阶段化算法专题与成长路线</div>
          </div>
        </a>
        <a class="ap-bento-card" href="/ranking">
          <div class="ap-bento-card__icon ap-bento-card__icon--amber">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>
          </div>
          <div>
            <div class="ap-bento-card__title">排名 Ranking</div>
            <div class="ap-bento-card__desc">查看全站过题与训练排名</div>
          </div>
        </a>
      </div>
    `;
    const row = document.createElement('div');
    row.className = 'row';
    row.appendChild(heroWrap);
    mainRow.parentElement?.insertBefore(row, mainRow);

    // Hide empty discussion-node sidebar box to keep homepage ultra-clean
    document.querySelectorAll<HTMLDivElement>('.section.side').forEach((sec) => {
      const list = sec.querySelector<HTMLUListElement>('ul.group-list');
      if (list && list.children.length === 0) {
        sec.style.display = 'none';
      }
    });
  };

  const applyAll = () => {
    enhanceNavbar();
    enhanceAuthPages();
    enhanceHomepage();
  };

  applyAll();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyAll);
  }
})();
