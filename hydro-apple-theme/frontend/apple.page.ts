import './apple.css';

// Upgrade-safe lightweight DOM polish: keep USSTOJ branding crisp in both guest & logged-in views.
(() => {
  if (typeof document === 'undefined') return;
  const applyBrandPolish = () => {
    const secondary = document.querySelector<HTMLOListElement>('.nav__list--secondary');
    if (secondary) {
      const domainImgs = secondary.querySelectorAll<HTMLImageElement>('img.user-profile-avatar');
      domainImgs.forEach((img) => {
        if (!img.getAttribute('src') || img.src.includes('gravatar.com/avatar/d41d8cd98f00b204e9800998ecf8427e')) {
          img.src = '/usstoj-icon.png';
        }
      });
      // For guest view (no domain avatar shown in top-right), show a crisp USST globe badge on top-right
      if (domainImgs.length === 0 && !secondary.querySelector('.usstoj-nav-badge')) {
        const li = document.createElement('li');
        li.className = 'nav__list-item';
        const a = document.createElement('a');
        a.href = '/';
        a.className = 'nav__item usstoj-nav-badge';
        a.title = 'USSTOJ';
        a.style.display = 'inline-flex';
        a.style.alignItems = 'center';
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
  };
  applyBrandPolish();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyBrandPolish);
  }
})();
