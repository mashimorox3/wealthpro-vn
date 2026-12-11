/**
 * WealthPro VN — Privacy-Safe Starter Seed (GitHub Pages Public PWA)
 * Dữ liệu cá nhân thực tế được lưu RIÊNG TƯ trong Google Drive của bạn và tự động kéo về
 * ngay khi kết nối Google Web App URL (hoặc mở Magic Link).
 */
window.WEALTH_SEED = {
  version: '2026.12.11-gh',
  sourceFile: 'Google Drive Sync',
  driveFileId: '',
  lastSyncedFromExcel: '',

  settings: {
    theme: 'dark',
    valuationMode: 'market',
    deductLiabilities: true,
    includeKSInNav: true,
    inflationRate: 3.8,
    bankDepositBenchmark: 5.5,
    sbvRateBenchmark: 4.5,
    us10yBenchmark: 4.38,
    aiProvider: 'gemini',
    aiModel: 'gemini-2.5-flash',
    aiApiKey: '',
    driveSync: {
      fileId: '',
      fileName: 'Tai_san_dau_tu.xlsx',
      mode: 'apps_script',
      appsScriptUrl: '',
      googleClientId: '',
      autoSync: true,
      lastSyncAt: '',
      lastSyncStatus: ''
    },
    backupMirrors: {
      primaryUrl: '',
      backupUrl1: '',
      backupUrl2: ''
    }
  },

  categories: [
    { id: 'vndirect_duong', label: 'Trái phiếu / DBond (TK 1)', short: 'DBond TK1', color: '#10b981', icon: 'shield' },
    { id: 'vndirect_melien', label: 'Trái phiếu / DBond (TK 2)', short: 'DBond TK2', color: '#38bdf8', icon: 'layers' },
    { id: 'real_estate', label: 'Bất động sản', short: 'BĐS', color: '#f59e0b', icon: 'home' },
    { id: 'ks_bonds', label: 'Trái phiếu Đang thu hồi', short: 'Thu hồi', color: '#ef4444', icon: 'alert' },
    { id: 'business', label: 'Kinh doanh / Góp vốn', short: 'Kinh doanh', color: '#ec4899', icon: 'briefcase' },
    { id: 'retirement', label: 'Tích sản hưu trí', short: 'Hưu trí', color: '#14b8a6', icon: 'piggy' },
    { id: 'stocks', label: 'Cổ phiếu', short: 'Cổ phiếu', color: '#818cf8', icon: 'trending' },
    { id: 'other', label: 'Tài sản khác (Vàng/Tiền gửi/Crypto)', short: 'Khác', color: '#a855f7', icon: 'coins' }
  ],

  liabilities: [],

  investments: [
    {
      id: 'demo-bond-1',
      category: 'vndirect_duong',
      account: 'Tài khoản mẫu',
      name: 'Khoản mẫu — Kết nối Google Web App để tải dữ liệu thật của bạn',
      code: 'DEMO',
      type: 'DBond 12 tháng',
      quantity: 1,
      unit: 'HĐ',
      initialPrincipal: 100000000,
      recoveredPrincipal: 0,
      principal: 100000000,
      marketValue: 100000000,
      investDate: '2026-06-01',
      maturityDate: '2027-06-01',
      interestRate: 9.5,
      interestLabel: '9,5%/năm',
      expectedTotal: 109500000,
      expectedProfit: 9500000,
      receivedInterest: 0,
      includeInTotal: true,
      status: 'active',
      note: 'Dữ liệu mẫu bảo mật cho bản GitHub công khai. Vào Drive Sync & Backup dán Google Web App URL (hoặc nạp JSON) để tự động tải toàn bộ danh mục thật của bạn.'
    }
  ],

  closedDeals: [],

  marketIndices: [
    { code: 'VNINDEX', name: 'VN-Index', value: 1671.98, change: 29.12, changePct: 1.77, volume: '982.4M', valueBn: '24,850 tỷ' },
    { code: 'VN30', name: 'VN30-Index', value: 1798.45, change: 31.60, changePct: 1.79, volume: '368.1M', valueBn: '12,420 tỷ' },
    { code: 'HNX', name: 'HNX-Index', value: 268.42, change: 3.18, changePct: 1.20, volume: '86.5M', valueBn: '1,790 tỷ' },
    { code: 'UPCOM', name: 'UPCOM-Index', value: 112.15, change: 0.74, changePct: 0.66, volume: '61.2M', valueBn: '980 tỷ' }
  ],

  stocksWatchlist: [
    { symbol: 'VND', name: 'Chứng khoán VNDirect', exchange: 'HOSE', sector: 'Chứng khoán', ref: 19400, ceil: 20750, floor: 18050, price: 20100, high: 20300, low: 19350, vol: 24600000 },
    { symbol: 'SSI', name: 'Chứng khoán SSI', exchange: 'HOSE', sector: 'Chứng khoán', ref: 34200, ceil: 36550, floor: 31850, price: 35500, high: 35800, low: 34100, vol: 28900000 },
    { symbol: 'VCB', name: 'Ngân hàng Vietcombank', exchange: 'HOSE', sector: 'Ngân hàng', ref: 96500, ceil: 103200, floor: 89800, price: 98200, high: 98800, low: 96200, vol: 2850000 },
    { symbol: 'TCB', name: 'Ngân hàng Techcombank', exchange: 'HOSE', sector: 'Ngân hàng', ref: 31800, ceil: 34000, floor: 29600, price: 32600, high: 32900, low: 31750, vol: 19200000 },
    { symbol: 'MBB', name: 'Ngân hàng Quân Đội', exchange: 'HOSE', sector: 'Ngân hàng', ref: 28500, ceil: 30450, floor: 26550, price: 29150, high: 29400, low: 28400, vol: 22100000 },
    { symbol: 'FPT', name: 'Tập đoàn FPT', exchange: 'HOSE', sector: 'Công nghệ', ref: 156000, ceil: 166900, floor: 145100, price: 159500, high: 160800, low: 155800, vol: 4320000 },
    { symbol: 'HPG', name: 'Tập đoàn Hòa Phát', exchange: 'HOSE', sector: 'Thép', ref: 31200, ceil: 33350, floor: 29050, price: 31950, high: 32200, low: 31100, vol: 34500000 },
    { symbol: 'VIC', name: 'Tập đoàn Vingroup', exchange: 'HOSE', sector: 'Bất động sản', ref: 68500, ceil: 73200, floor: 63800, price: 72800, high: 73200, low: 68600, vol: 16400000 },
    { symbol: 'VHM', name: 'Vinhomes', exchange: 'HOSE', sector: 'Bất động sản', ref: 54200, ceil: 57900, floor: 50500, price: 56100, high: 56800, low: 54000, vol: 14200000 },
    { symbol: 'MWG', name: 'Thế Giới Di Động', exchange: 'HOSE', sector: 'Bán lẻ', ref: 72400, ceil: 77400, floor: 67400, price: 73800, high: 74500, low: 72100, vol: 7850000 },
    { symbol: 'FUEVFVND', name: 'Quỹ ETF DCVFMVN Diamond', exchange: 'HOSE', sector: 'ETF', ref: 36800, ceil: 39350, floor: 34250, price: 37450, high: 37600, low: 36750, vol: 1650000 }
  ],

  macroIndicators: {
    domestic: [
      { id: 'usd_vnd_vcb', name: 'Tỷ giá USD/VND (VCB bán)', value: '26.210 ₫', change: '-0,25%', trend: 'down', status: 'watch', detail: 'Tỷ giá trung tâm NHNN: 25.694 ₫' },
      { id: 'gold_sjc', name: 'Vàng miếng SJC (Bán ra)', value: '136,5 triệu', change: '-0,8%', trend: 'down', status: 'warning', detail: 'Chênh lệch mua-bán ~4,5tr/lượng' },
      { id: 'sbv_rate', name: 'Lãi suất tái cấp vốn NHNN', value: '4,50%/năm', change: 'Ổn định', trend: 'flat', status: 'good', detail: 'Huy động 12T phổ biến ~5,0–5,8%' },
      { id: 'vn_gdp', name: 'Tăng trưởng GDP Việt Nam', value: '7,4% (2026E)', change: '+0,4% YoY', trend: 'up', status: 'good', detail: 'Động lực FDI, xuất khẩu & đầu tư công' },
      { id: 'vn_cpi', name: 'Lạm phát CPI bình quân', value: '3,82%', change: '<4,5%', trend: 'flat', status: 'good', detail: 'Lạm phát trong tầm kiểm soát' },
      { id: 'corp_bond', name: 'Lợi suất Trái phiếu DN', value: '9,0 – 10,5%', change: '+0,6% YoY', trend: 'up', status: 'good', detail: 'Hấp dẫn so với gửi tiết kiệm 12T' }
    ],
    international: [
      { id: 'fed_rate', name: 'Lãi suất Fed (FOMC)', value: '4,00 – 4,25%', change: '+25 bps', trend: 'up', status: 'warning', detail: 'Duy trì mặt bằng lãi suất USD cao' },
      { id: 'sp500', name: 'S&P 500 (Mỹ)', value: '6.142 pt', change: '+0,62%', trend: 'up', status: 'good', detail: 'Nhóm công nghệ & tài chính dẫn dắt' },
      { id: 'dxy', name: 'Chỉ số USD Index (DXY)', value: '106,8', change: '-0,31%', trend: 'down', status: 'watch', detail: 'Neo cao trước kỳ họp chính sách' },
      { id: 'us10y', name: 'Lợi suất TPCP Mỹ 10Y', value: '4,38%', change: '+4 bps', trend: 'up', status: 'watch', detail: 'Thận trọng dòng vốn toàn cầu' },
      { id: 'xau_usd', name: 'Vàng thế giới (XAU/USD)', value: '$3.890 /oz', change: '-0,45%', trend: 'down', status: 'watch', detail: 'Điều chỉnh kỹ thuật vùng đỉnh' },
      { id: 'brent', name: 'Dầu thô Brent', value: '$73,4 /thùng', change: '+0,85%', trend: 'up', status: 'good', detail: 'Ổn định áp lực chi phí năng lượng' }
    ]
  },

  newsBaseline: [
    {
      id: 'n1',
      region: 'domestic',
      category: 'Thị trường & Vĩ mô',
      source: 'VnExpress',
      publishedAt: '2026-12-09',
      title: 'VN-Index bật tăng mạnh vượt mốc 1.670 điểm với thanh khoản sôi động',
      summary: 'Dòng tiền cải thiện mạnh ở nhóm tài chính, bất động sản và hạ tầng nhờ kỳ vọng tăng trưởng thương mại và giải ngân đầu tư công.',
      impact: 'positive',
      portfolioRelevance: 'Tích cực cho triển vọng cổ phiếu & thanh khoản thị trường tài chính.',
      url: 'https://vnexpress.net/kinh-doanh'
    },
    {
      id: 'n2',
      region: 'international',
      category: 'Chính sách tiền tệ',
      source: 'CNBC',
      publishedAt: '2026-12-09',
      title: 'Fed duy trì lập trường thận trọng với lạm phát, giữ mặt bằng lãi suất USD ở vùng 4,0–4,25%',
      summary: 'Lợi suất trái phiếu Mỹ neo cao giúp duy trì mặt bằng lợi suất thu nhập cố định toàn cầu ở mức hấp dẫn.',
      impact: 'caution',
      portfolioRelevance: 'Có lợi khi tái tục các khoản trái phiếu lãi suất cao, cần cân đối tỷ trọng đa dạng.',
      url: 'https://www.cnbc.com/economy/'
    }
  ]
};
