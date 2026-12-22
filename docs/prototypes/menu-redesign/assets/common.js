window.Proto = {
  money(n) {
    return '₦' + Number(n).toLocaleString('en-NG');
  },
  catImage(cat) {
    const key = cat.slug.split('-')[0];
    return 'assets/categories/' + key + '.svg';
  },
  itemCount(cat) {
    return cat.items.filter(i => i.available !== false).length;
  },
  escape(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  },
  itemRow(item, className = 'proto-item') {
    if (item.available === false) {
      return `<div class="${className} is-sold-out"><span class="item-name">${this.escape(item.name)}</span><span class="item-lead"></span><span class="item-price">${this.money(item.price)}</span><span class="sold-out">Sold Out</span></div>`;
    }
    return `<div class="${className}"><span class="item-name">${this.escape(item.name)}</span><span class="item-lead"></span><span class="item-price">${this.money(item.price)}</span></div>`;
  }
};
