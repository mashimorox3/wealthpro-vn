/**
 * Module dữ liệu Chứng khoán Việt Nam & Tin tức Vĩ mô Live
 * Hỗ trợ:
 *  1) Chạy trực tiếp trong Google Web App (google.script.run -> UrlFetchApp, 0% CORS)
 *  2) Chạy trên GitHub Pages có kết nối Google Web App URL (?action=stocks / ?action=news, 0% CORS)
 *  3) Fallback trực tiếp VNDirect Finfo API & RSS2JSON
 */
window.WealthMarket = (() => {
  const isGasEnv = () => !!(window.google && window.google.script && window.google.script.run);

  function getAppsScriptUrl() {
    try {
      const raw = localStorage.getItem('wealthpro_vn_state_v1');
      if (!raw) return '';
      const st = JSON.parse(raw);
      const u = (st?.settings?.driveSync?.appsScriptUrl || '').trim();
      return u.startsWith('https://script.google.com/') ? u : '';
    } catch (_) { return ''; }
  }

  function calcBand(exchange, ref) {
    const pct = exchange === 'HNX' ? 0.10 : exchange === 'UPCOM' ? 0.15 : 0.07;
    const step = ref < 10000 ? 10 : ref < 50000 ? 50 : 100;
    const ceil = Math.floor((ref * (1 + pct)) / step) * step;
    const floor = Math.ceil((ref * (1 - pct)) / step) * step;
    return { ceil, floor };
  }

  function parseVndirectStockRows(rows) {
    const quotes = {};
    const seen = new Set();
    (rows || []).forEach(row => {
      const sym = (row.code || '').toUpperCase();
      if (!sym || seen.has(sym)) return;
      seen.add(sym);
      const close = Math.round((row.close || 0) * 1000);
      const ref = Math.round(((row.basicPrice || row.open || row.close) || 0) * 1000);
      const high = Math.round((row.high || row.close || 0) * 1000);
      const low = Math.round((row.low || row.close || 0) * 1000);
      const ceil = row.ceilingPrice ? Math.round(row.ceilingPrice * 1000) : null;
      const floor = row.floorPrice ? Math.round(row.floorPrice * 1000) : null;
      if (close > 0) {
        quotes[sym] = {
          price: close, ref: ref || close, high: high || close, low: low || close,
          ceil, floor, vol: row.nmVolume || row.volume || 0, date: row.date || ''
        };
      }
    });
    return quotes;
  }

  function gasCall(fnName, arg) {
    return new Promise((resolve, reject) => {
      try {
        const runner = window.google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);
        if (arg !== undefined) runner[fnName](arg);
        else runner[fnName]();
      } catch (e) { reject(e); }
    });
  }

  async function fetchStocksLive(watchlist) {
    const symbols = watchlist.map(s => s.symbol.toUpperCase()).join(',');
    const result = { updated: 0, source: 'fallback', indices: null, quotes: {} };

    // 1. Nếu đang chạy trong Google Web App (script.google.com)
    if (isGasEnv()) {
      try {
        const data = await gasCall('apiGetStocks', symbols);
        if (data && (data.quotes || data.indices)) {
          if (Array.isArray(data.indices) && data.indices.length) result.indices = data.indices;
          if (data.quotes && Object.keys(data.quotes).length) {
            result.quotes = data.quotes;
            result.updated = Object.keys(data.quotes).length;
            result.source = 'VNDirect Live (Google Web App)';
            return result;
          }
        }
      } catch (_) {}
    }

    // 2. Nếu chạy trên GitHub Pages & đã nối Google Web App URL -> gọi qua Apps Script proxy (0% CORS)
    const gasUrl = getAppsScriptUrl();
    if (gasUrl) {
      try {
        const sep = gasUrl.includes('?') ? '&' : '?';
        const r = await fetch(`${gasUrl}${sep}action=stocks&symbols=${encodeURIComponent(symbols)}&_t=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) {
          const data = await r.json();
          if (data && (data.quotes || data.indices)) {
            if (Array.isArray(data.indices) && data.indices.length) result.indices = data.indices;
            if (data.quotes && Object.keys(data.quotes).length) {
              result.quotes = data.quotes;
              result.updated = Object.keys(data.quotes).length;
              result.source = 'VNDirect Live (Google Web App Proxy)';
              return result;
            }
          }
        }
      } catch (_) {}
    }

    // 3. Local server.ps1 proxy (nếu chạy trên localhost)
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      try {
        const r = await fetch(`/api/stocks?symbols=${encodeURIComponent(symbols)}`, { cache: 'no-store' });
        if (r.ok) {
          const data = await r.json();
          if (data?.quotes && Object.keys(data.quotes).length) {
            result.indices = data.indices || null;
            result.quotes = data.quotes;
            result.updated = Object.keys(data.quotes).length;
            result.source = 'VNDirect Live (Local Proxy)';
            return result;
          }
        }
      } catch (_) {}
    }

    // 4. Fallback trực tiếp từ trình duyệt
    const directUrl = `https://finfo-api.vndirect.com.vn/v4/stock_prices?sort=date:desc&q=${encodeURIComponent('code:' + symbols)}&size=80`;
    for (const attempt of [
      { url: directUrl, label: 'VNDirect Finfo API (Direct)' },
      { url: `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`, label: 'VNDirect Finfo (CORS Relay)' }
    ]) {
      try {
        const resp = await fetch(attempt.url);
        if (!resp.ok) continue;
        const json = await resp.json();
        const quotes = parseVndirectStockRows(json.data);
        if (Object.keys(quotes).length > 0) {
          result.quotes = quotes;
          result.updated = Object.keys(quotes).length;
          result.source = attempt.label;
          return result;
        }
      } catch (_) {}
    }

    return result;
  }

  async function fetchNewsLive() {
    // 1. Google Web App native
    if (isGasEnv()) {
      try {
        const data = await gasCall('apiGetNews');
        if (data?.items?.length) return { items: data.items, source: 'RSS Live (Google Web App)' };
      } catch (_) {}
    }

    // 2. GitHub Pages -> Google Web App Proxy
    const gasUrl = getAppsScriptUrl();
    if (gasUrl) {
      try {
        const sep = gasUrl.includes('?') ? '&' : '?';
        const r = await fetch(`${gasUrl}${sep}action=news&_t=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) {
          const data = await r.json();
          if (data?.items?.length) return { items: data.items, source: 'RSS Live (Google Web App)' };
        }
      } catch (_) {}
    }

    // 3. Fallback rss2json
    try {
      const feeds = [
        { url: 'https://cafef.vn/thi-truong-chung-khoan.rss', region: 'domestic', category: 'Chứng khoán VN', source: 'CafeF' },
        { url: 'https://cafef.vn/vi-mo-dau-tu.rss', region: 'domestic', category: 'Vĩ mô & Đầu tư', source: 'CafeF' },
        { url: 'https://vnexpress.net/rss/kinh-doanh.rss', region: 'domestic', category: 'Kinh doanh VN', source: 'VnExpress' },
        { url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html', region: 'international', category: 'Vĩ mô Quốc tế', source: 'CNBC' }
      ];
      const all = [];
      for (const f of feeds) {
        try {
          const r = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(f.url)}`);
          if (!r.ok) continue;
          const j = await r.json();
          (j.items || []).slice(0, 4).forEach((it, idx) => {
            const cleanDesc = (it.description || '').replace(/<[^>]+>/g, '').trim().slice(0, 210);
            all.push({
              id: `live-${f.source}-${idx}-${Date.now()}`,
              region: f.region,
              category: f.category,
              source: f.source,
              publishedAt: (it.pubDate || '').slice(0, 16),
              title: it.title || '',
              summary: cleanDesc,
              impact: classifySentiment(it.title + ' ' + cleanDesc),
              portfolioRelevance: buildRelevanceHint(it.title + ' ' + cleanDesc),
              url: it.link || '#'
            });
          });
        } catch (_) {}
      }
      if (all.length) return { items: all, source: 'RSS Live (CafeF, VnExpress, CNBC)' };
    } catch (_) {}

    return { items: null, source: 'offline' };
  }

  function classifySentiment(text) {
    const t = (text || '').toLowerCase();
    if (/(tăng mạnh|bứt phá|kỷ lục|phục hồi|tích cực|hiệp định|nâng hạng|lãi lớn|vượt đỉnh|ổn định|hạ nhiệt|rally|gain|surge)/.test(t)) return 'positive';
    if (/(giảm sâu|lao dốc|rủi ro|lạm phát tăng|nâng lãi suất|nợ xấu|vỡ nợ|cảnh báo|áp lực|căng thẳng|drop|fall|inflation|hike)/.test(t)) return 'caution';
    return 'neutral';
  }

  function buildRelevanceHint(text) {
    const t = (text || '').toLowerCase();
    if (/(trái phiếu|lãi suất|fed|nhnn|tín dụng|ngân hàng|bond|rate)/.test(t)) return 'Liên quan trực tiếp đến lãi suất tái tục khối DBond và chi phí vốn.';
    if (/(bất động sản|đất nền|luật đất đai)/.test(t)) return 'Ảnh hưởng trực tiếp đến định giá và thanh khoản danh mục Bất động sản.';
    if (/(chứng khoán|vn-index|hnx|đầu tư công|xây dựng|cổ phiếu)/.test(t)) return 'Hữu ích để đánh giá cơ hội giải ngân cổ phiếu / ETF khi DBond đáo hạn.';
    if (/(vàng|tỷ giá|usd|dầu|chiến tranh|thuế quan|mỹ|gold|oil)/.test(t)) return 'Yếu tố vĩ mô ảnh hưởng tỷ giá USD/VND, lạm phát và tài sản phòng thủ.';
    return 'Tin tức bối cảnh thị trường tài chính giúp theo dõi xu hướng dòng tiền.';
  }

  function applyQuotesToState(state, marketResult) {
    if (!marketResult) return 0;
    let count = 0;
    if (Array.isArray(marketResult.indices) && marketResult.indices.length) state.marketIndices = marketResult.indices;
    const quotes = marketResult.quotes || {};
    state.stocksWatchlist.forEach(st => {
      const q = quotes[st.symbol.toUpperCase()];
      if (q && q.price > 0) {
        st.ref = q.ref || st.ref;
        st.price = q.price;
        st.high = q.high || st.price;
        st.low = q.low || st.price;
        const band = calcBand(st.exchange, st.ref);
        st.ceil = q.ceil || band.ceil;
        st.floor = q.floor || band.floor;
        if (q.vol) st.vol = q.vol;
        st.lastUpdated = q.date || new Date().toISOString().slice(0, 10);
        count++;
      }
    });
    state.investments.forEach(inv => {
      if (inv.category === 'stocks' && inv.code) {
        const match = state.stocksWatchlist.find(s => s.symbol.toUpperCase() === inv.code.toUpperCase());
        if (match && match.price > 0) {
          inv.currentPrice = match.price;
          inv.marketValue = Math.round((inv.quantity || 0) * match.price);
          inv.expectedTotal = inv.marketValue;
        }
      }
    });
    return count;
  }

  return { fetchStocksLive, fetchNewsLive, applyQuotesToState, calcBand, classifySentiment, buildRelevanceHint };
})();
