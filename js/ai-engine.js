/**
 * AI Dự Đoán Xu Hướng Tài Chính & Cố Vấn Danh Mục (Dual-Mode v3):
 * Phản ánh chính xác: không còn chứng khoán, KSFinance đã chống trùng 1,138 tỷ, và nghĩa vụ nợ nợ dài hạn nghĩa vụ nợ dài hạn (15-20 năm).
 */
window.WealthAI = (() => {
  function fmtBn(v) {
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + ' tỷ ₫';
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + ' triệu ₫';
    return Math.round(v).toLocaleString('vi-VN') + ' ₫';
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(dateStr + 'T00:00:00');
    return Math.round((target - today) / 86400000);
  }

  function computeQuantAnalysis(state, metrics) {
    const active = state.investments.filter(i => i.status !== 'closed' && i.includeInTotal !== false);
    const bonds = active.filter(i => i.category === 'vndirect_duong' || i.category === 'vndirect_melien');
    const ksItems = active.filter(i => i.category === 'ks_bonds');
    const reItems = active.filter(i => i.category === 'real_estate');
    const stockItems = active.filter(i => i.category === 'stocks');

    const grossAssets = metrics.grossAssets || 1;
    const totalLiabilities = metrics.totalLiabilities || 0;
    const netWorth = metrics.netWorth;

    const bondTotal = bonds.reduce((s, i) => s + (i.principal || 0), 0);
    const bondProfit = bonds.reduce((s, i) => s + (i.expectedProfit || 0), 0);
    const ksTotal = ksItems.reduce((s, i) => s + (i.principal || 0), 0);
    const reVal = reItems.reduce((s, i) => s + (state.settings.valuationMode === 'market' ? (i.marketValue || i.principal) : i.principal), 0);
    const stockVal = stockItems.reduce((s, i) => s + (i.marketValue || i.principal || 0), 0);

    const vndShare = (bondTotal / grossAssets) * 100;
    const ksShare = (ksTotal / grossAssets) * 100;
    const reShare = (reVal / grossAssets) * 100;
    const stockShare = (stockVal / grossAssets) * 100;
    const debtToAsset = (totalLiabilities / grossAssets) * 100;

    const weightedRate = bondTotal > 0
      ? bonds.reduce((s, b) => s + (b.principal || 0) * (b.interestRate || 0), 0) / bondTotal
      : 0;
    const realYield = weightedRate - (state.settings.inflationRate || 3.8);
    const spreadVsBank = weightedRate - (state.settings.bankDepositBenchmark || 5.5);

    const shares = metrics.allocation.map(a => (a.value / grossAssets) * 100);
    const hhi = Math.round(shares.reduce((s, p) => s + p * p, 0));

    let score = 80;
    if (vndShare > 55) score -= 9;
    if (ksShare > 8) score -= 8;
    if (stockShare === 0) score -= 4; // Thiếu tài sản tăng trưởng thanh khoản cao
    if (realYield >= 5.0) score += 7;
    if (reShare >= 15 && reShare <= 35) score += 4;
    if (netWorth > 0) score += 4;
    score = Math.max(45, Math.min(96, Math.round(score)));

    const issuerMap = {};
    bonds.forEach(b => {
      const key = (b.name.includes('IPA') ? 'Tập đoàn IPA' : b.name.includes('TNRE') || b.name.includes('TRE') ? 'TNRE (TRE)' : b.name.includes('DIT') ? 'DIT22401' : 'TNDL');
      issuerMap[key] = (issuerMap[key] || 0) + (b.principal || 0);
    });
    const issuerBreakdown = Object.entries(issuerMap)
      .map(([name, value]) => ({ name, value, pct: (value / (bondTotal || 1)) * 100 }))
      .sort((a, b) => b.value - a.value);

    const upcoming = bonds
      .map(b => ({ ...b, daysLeft: daysUntil(b.maturityDate) }))
      .filter(b => b.daysLeft !== null && b.daysLeft <= 180)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const scenarios = [
      {
        name: 'Kịch bản Tích cực (Lãi suất duy trì cao)',
        rate: +(weightedRate + 0.6).toFixed(2),
        annualIncome: Math.round(bondTotal * (weightedRate + 0.6) / 100),
        driver: 'Fed giữ lãi suất 4,0–4,25% → lợi suất TPDN tại VN neo cao 9,8–10,8%/năm.'
      },
      {
        name: 'Kịch bản Cơ sở (Ổn định vĩ mô)',
        rate: +weightedRate.toFixed(2),
        annualIncome: Math.round(bondTotal * weightedRate / 100),
        driver: 'NHNN giữ ổn định lãi suất điều hành 4,5%, DBond giữ bình quân ~9,37%/năm (vượt tiết kiệm +3,87%).'
      },
      {
        name: 'Kịch bản Thận trọng (Lãi suất hạ nhiệt)',
        rate: +(Math.max(6.5, weightedRate - 1.2)).toFixed(2),
        annualIncome: Math.round(bondTotal * Math.max(6.5, weightedRate - 1.2) / 100),
        driver: 'Lợi suất trái phiếu hạ về ~8,1% nhưng cổ phiếu & BĐS Bất động sản bứt tốc.'
      }
    ];

    const assetOutlooks = [
      {
        asset: 'Trái phiếu DN / DBond',
        stance: 'TÍCH CỰC CÓ CHỌN LỌC',
        badge: 'badge-green',
        score: '8.0/10',
        horizon: '6–12 tháng',
        rationale: `Hiệu suất BQ ${weightedRate.toFixed(2)}%/năm vượt tiết kiệm 12T (+${spreadVsBank.toFixed(2)}%) và thực dương +${realYield.toFixed(2)}% sau CPI. Cần giảm dần tỷ trọng tập trung IPA (${((issuerMap['Tập đoàn IPA'] || 0) / (bondTotal || 1) * 100).toFixed(0)}% DBond).`
      },
      {
        asset: 'Cổ phiếu VN (Hiện tại: 0%)',
        stance: 'CƠ HỘI GIẢI NGÂN DẦN',
        badge: 'badge-green',
        score: '8.2/10',
        horizon: '6–18 tháng',
        rationale: 'Bạn hiện không còn nắm cổ phiếu nào. Với cú hích Hiệp định thương mại Việt–Mỹ & VN-Index >1.670, có thể trích 10–15% tiền DBond đáo hạn giải ngân dần vào ETF VN30/Diamond hoặc cổ phiếu đầu ngành.'
      },
      {
        asset: 'Bất động sản (Bất động sản / PT)',
        stance: 'PHỤC HỒI TRUNG HẠN',
        badge: 'badge-blue',
        score: '7.6/10',
        horizon: '12–36 tháng',
        rationale: 'Du lịch Khánh Hòa – Bình Thuận & hạ tầng cao tốc tạo lực đẩy trung hạn cho lô Bất động sản (126m²) và đất Đất nền (>2.300m²).'
      },
      {
        asset: 'Quỹ đối ứng Nợ nợ dài hạn (15–20 năm)',
        stance: 'QUẢN TRỊ RẤT AN TOÀN',
        badge: 'badge-blue',
        score: '8.5/10',
        horizon: '15–20 năm',
        rationale: `Khoản nợ ${fmtBn(totalLiabilities)} không áp lực ngắn hạn (tỷ lệ Nợ/Tổng TS ${debtToAsset.toFixed(1)}%). Chỉ cần duy trì lãi kép 8–9%/năm trên 1 tỷ đồng đã đủ tạo >nợ dài hạn sau 18–20 năm!`
      },
      {
        asset: 'Gốc KS đang thu hồi',
        stance: 'ƯU TIÊN THU HỒI GỐC',
        badge: 'badge-red',
        score: '4.2/10',
        horizon: 'Liên tục',
        rationale: `Chỉ tính phần gốc còn lại ${fmtBn(ksTotal)} (đã loại trừ khoản thu hồi chuyển kênh thu hồi chuyển sang DBond để không tính trùng). Tiếp tục bám sát lịch hoàn gốc.`
      }
    ];

    const actionItems = [
      {
        priority: 'KHẨN CẤP (20–30 NGÀY TỚI)',
        tone: 'urgent',
        title: 'Kế hoạch tái đầu tư 1,025 tỷ DBond đáo hạn T12/2026 – T01/2027',
        detail: 'Khoản TNRE 02 (108,7tr ngày 31/12/2026) và DIT22401 (916,6tr ngày 05/01/2027) chuẩn bị đáo hạn. Gợi ý: Tái tục 65% vào DBond lãi suất ≥9,5% (chọn tổ chức phát hành khác IPA), trích 20% tích lũy dần ETF/cổ phiếu đầu ngành (vì hiện đang 0% cổ phiếu), 15% tiền mặt dự phòng.'
      },
      {
        priority: 'TRUNG HẠN (Q2/2027)',
        tone: 'warn',
        title: 'Phân tán rủi ro khi IPA 17 (3,658 tỷ) đáo hạn 26/04/2027',
        detail: 'Riêng IPA 17 chiếm >52% khối DBond. Khi đáo hạn T4/2027 nên chia tối thiểu thành 3–4 kênh (trái phiếu tổ chức khác, chứng chỉ tiền gửi, ETF cổ phiếu, 5–8% vàng phòng thủ).'
      },
      {
        priority: 'KẾ HOẠCH NỢ nợ dài hạn nghĩa vụ nợ dài hạn',
        tone: 'info',
        title: 'Chiến lược tài sản dài hạn 15–20 năm cho nghĩa vụ nợ dài hạn',
        detail: `Hiện Tài sản ròng (sau trừ nợ dài hạn nợ) đạt ${fmtBn(netWorth)}. Nhờ lãi DBond ~591 triệu/năm đang chạy đều, dòng tiền lãi chỉ trong ~7–8 năm đã tương đương toàn bộ khoản nợ dài hạn mà không cần bán BĐS.`
      },
      {
        priority: 'RÀ SOÁT DANH MỤC',
        tone: 'good',
        title: 'Cập nhật ngay các khoản đã chốt & đồng bộ file Excel Drive',
        detail: 'Dùng nút Sửa / Chốt lãi-lỗ ngay trong Bảng Ma trận Tổng Tài Sản để rà soát các mục cũ (như Thỏ xuất Nhật 200tr), sau đó bấm "Cập nhật lên Excel Drive" để đồng bộ file gốc.'
      }
    ];

    return {
      score,
      hhi,
      weightedRate,
      realYield,
      spreadVsBank,
      vndShare,
      ksShare,
      reShare,
      stockShare,
      debtToAsset,
      bondTotal,
      bondProfit,
      ksTotal,
      totalLiabilities,
      netWorth,
      issuerBreakdown,
      upcoming,
      scenarios,
      assetOutlooks,
      actionItems
    };
  }

  function buildContextPrompt(state, metrics, userQuestion) {
    const q = computeQuantAnalysis(state, metrics);
    const topNews = (state.newsItems || []).slice(0, 8).map(n => `- [${n.region === 'domestic' ? 'VN' : 'Quốc tế'} | ${n.source}] ${n.title}`).join('\n');
    const domesticMacro = (state.macroIndicators?.domestic || []).map(m => `${m.name}: ${m.value} (${m.change})`).join('; ');
    const intlMacro = (state.macroIndicators?.international || []).map(m => `${m.name}: ${m.value} (${m.change})`).join('; ');
    const upcomingStr = q.upcoming.map(u => `- ${u.name}: Vốn ${fmtBn(u.principal)}, Lãi DK ${fmtBn(u.expectedProfit)}, LS ${u.interestRate}%, Đáo hạn ${u.maturityDate} (còn ${u.daysLeft} ngày)`).join('\n');
    const allocStr = metrics.allocation.map(a => `- ${a.label}: ${fmtBn(a.value)} (${a.pct.toFixed(1)}%)`).join('\n');
    const liabStr = (state.liabilities || []).map(l => `- ${l.name}: ${fmtBn(l.amount)} (${l.dueTerm})`).join('\n');

    return `Bạn là Chuyên gia Hoạch định Tài sản & Chiến lược Đầu tư cấp cao (CFA) tại Việt Nam. Hãy phân tích bằng tiếng Việt súc tích, thực tế, có số liệu cụ thể, chia mục rõ ràng bằng Markdown.

=== THỜI ĐIỂM PHÂN TÍCH ===
Ngày: ${new Date().toISOString().slice(0, 10)}

=== CÂN ĐỐI TÀI SẢN THỰC TẾ (KHÔNG TRÙNG LẶP) ===
- Tổng Tài sản Gộp (Gross Assets, chế độ ${state.settings.valuationMode === 'market' ? 'giá thị trường' : 'giá vốn'}): ${fmtBn(metrics.grossAssets)}
- Tổng Nghĩa vụ nợ dài hạn: ${fmtBn(metrics.totalLiabilities)}
${liabStr}
- Tài sản Ròng thực tế (Net Worth = Tổng TS − Nợ): ${fmtBn(metrics.netWorth)}
- Tổng lãi dự kiến DBond đang chạy: +${fmtBn(metrics.totalExpectedProfit)} | Hiệu suất BQ gia quyền DBond: ${q.weightedRate.toFixed(2)}%/năm (Vượt tiết kiệm 12T: +${q.spreadVsBank.toFixed(2)}%, Lãi thực sau CPI: +${q.realYield.toFixed(2)}%)
- Lưu ý quan trọng: Hiện tại KHÔNG CÒN nắm giữ cổ phiếu (0%). Phần 1,138 tỷ thu hồi từ KSFinance đã nằm trong DBond nên KHÔNG cộng trùng vào KS (KS chỉ tính 1,101 tỷ gốc còn lại).
- Phân bổ Tài sản Gộp:
${allocStr}
- Tập trung tổ chức phát hành DBond: ${q.issuerBreakdown.map(i => `${i.name}: ${fmtBn(i.value)} (${i.pct.toFixed(1)}%)`).join(', ')}

=== LỊCH ĐÁO HẠN DBOND (180 NGÀY) ===
${upcomingStr || 'Không có khoản đáo hạn trong 180 ngày tới.'}

=== VĨ MÔ HIỆN TẠI ===
- Trong nước: ${domesticMacro}
- Quốc tế: ${intlMacro}

=== TIN TỨC & CHÍNH SÁCH MỚI NHẤT ===
${topNews}

=== YÊU CẦU ===
${userQuestion || `Hãy lập Báo cáo Dự báo Xu hướng Tài chính 6–12 tháng tới & Chiến lược tối ưu gồm 5 phần:
1. Đánh giá bối cảnh vĩ mô & chính sách trong nước/quốc tế.
2. Dự báo xu hướng 5 lớp tài sản với 3 kịch bản (Tích cực / Cơ sở / Thận trọng).
3. Đánh giá cân đối Tài sản Ròng sau khoản nợ dài hạn nợ dài hạn nghĩa vụ nợ dài hạn (15–20 năm) & rủi ro tập trung IPA/VNDirect.
4. Kế hoạch tái đầu tư chi tiết cho các khoản DBond đáo hạn T12/2026 – T04/2027 (có nên giải ngân lại cổ phiếu/ETF hay giữ thu nhập cố định?).
5. Bảng đề xuất tỷ trọng tái cân bằng mục tiêu.`}`;
  }

  function normalizeGeminiModel(raw) {
    let m = String(raw || '').trim();
    if (!m) return 'gemini-2.5-flash';
    m = m.replace(/^models\//i, '').trim();
    // Nếu người dùng gõ tên hiển thị có dấu cách (VD: "Gemini 2.5 Flash") -> chuyển thành slug chuẩn
    if (/\s/.test(m)) {
      m = m.toLowerCase().replace(/[^a-z0-9.\-]+/g, '-').replace(/^-+|-+$/g, '');
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(m) || !m.toLowerCase().startsWith('gemini')) {
      return 'gemini-2.5-flash';
    }
    return m;
  }

  async function discoverGeminiModel(apiKey) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
      if (!r.ok) return null;
      const j = await r.json();
      const usable = (j.models || [])
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, ''));
      const preferred = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemini-1.5-flash'];
      for (const p of preferred) {
        if (usable.includes(p)) return p;
      }
      return usable.find(n => n.includes('flash')) || usable[0] || null;
    } catch (_) {
      return null;
    }
  }

  async function callGeminiPayload(apiKey, model, payloadBody) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadBody)
    });
    if (!resp.ok) {
      let msg = '';
      try {
        const j = await resp.json();
        msg = j?.error?.message || JSON.stringify(j);
      } catch (_) {
        msg = await resp.text();
      }
      const err = new Error(`Gemini API lỗi (${resp.status}) [${model}]: ${msg.slice(0, 240)}`);
      err.status = resp.status;
      throw err;
    }
    const data = await resp.json();
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
    if (!text) {
      const reason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || 'EMPTY';
      throw new Error(`Gemini không trả nội dung (${reason}). Hãy thử diễn đạt lại câu hỏi.`);
    }
    return { text, model, provider: 'Gemini' };
  }

  async function callGeminiWithFallback(state, payloadBody) {
    const key = (state.settings.aiApiKey || '').trim();
    const primary = normalizeGeminiModel(state.settings.aiModel);
    try {
      return await callGeminiPayload(key, primary, payloadBody);
    } catch (firstErr) {
      if (firstErr.status === 400 || firstErr.status === 404) {
        const discovered = await discoverGeminiModel(key);
        const fallbacks = [...new Set([discovered, 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'].filter(Boolean))].filter(m => m !== primary);
        for (const fb of fallbacks) {
          try {
            const res = await callGeminiPayload(key, fb, payloadBody);
            state.settings.aiModel = fb;
            try { window.WealthStorage.save(state); } catch (_) {}
            return res;
          } catch (_) {}
        }
      }
      throw firstErr;
    }
  }

  async function callLLM(state, promptText) {
    const { aiProvider, aiModel, aiApiKey } = state.settings;
    if (!aiApiKey || !aiApiKey.trim()) throw new Error('NO_API_KEY');
    const key = aiApiKey.trim();

    if (aiProvider === 'openai') {
      const mdl = (aiModel || 'gpt-4o-mini').trim();
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify({
          model: mdl,
          temperature: 0.4,
          messages: [
            { role: 'system', content: 'Bạn là chuyên gia tài chính CFA tại Việt Nam. Trả lời bằng tiếng Việt rõ ràng, khách quan, phân tích trực tiếp vào câu hỏi của người dùng với số liệu cụ thể.' },
            { role: 'user', content: promptText }
          ]
        })
      });
      if (!resp.ok) {
        const t = await resp.text();
        throw new Error(`OpenAI API lỗi (${resp.status}): ${t.slice(0, 220)}`);
      }
      const data = await resp.json();
      return { text: data.choices?.[0]?.message?.content || 'Không nhận được phản hồi.', model: mdl, provider: 'OpenAI' };
    } else {
      return await callGeminiWithFallback(state, {
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: { temperature: 0.45, maxOutputTokens: 3072 }
      });
    }
  }

  /**
   * Hội thoại nhiều lượt (Multi-turn Real AI Chat) — KHÔNG dùng văn bản soạn sẵn
   */
  async function callChatLLM(state, metrics, history, userMessage) {
    const { aiProvider, aiModel, aiApiKey } = state.settings;
    if (!aiApiKey || !aiApiKey.trim()) throw new Error('NO_API_KEY');
    const key = aiApiKey.trim();

    const systemContext = buildContextPrompt(
      state,
      metrics,
      'Hãy đóng vai Cố vấn Tài chính cá nhân (CFA) trò chuyện trực tiếp bằng tiếng Việt. Trả lời thẳng vào câu hỏi của người dùng, dựa trên đúng số liệu danh mục & vĩ mô ở trên, ngắn gọn, sâu sắc, có gợi ý hành động cụ thể.'
    );

    const recentHistory = (history || []).slice(-10);

    if (aiProvider === 'openai') {
      const mdl = (aiModel || 'gpt-4o-mini').trim();
      const messages = [
        { role: 'system', content: systemContext },
        ...recentHistory.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content })),
        { role: 'user', content: userMessage }
      ];
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify({ model: mdl, temperature: 0.5, messages })
      });
      if (!resp.ok) throw new Error(`OpenAI API lỗi (${resp.status}): ${(await resp.text()).slice(0, 220)}`);
      const data = await resp.json();
      return { text: data.choices?.[0]?.message?.content || 'Không nhận được phản hồi.', model: mdl, provider: 'OpenAI' };
    } else {
      const contents = [
        ...recentHistory.map(m => ({
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: m.content }]
        })),
        { role: 'user', parts: [{ text: userMessage }] }
      ];
      return await callGeminiWithFallback(state, {
        system_instruction: { parts: [{ text: systemContext }] },
        contents,
        generationConfig: { temperature: 0.5, maxOutputTokens: 2048 }
      });
    }
  }

  async function testAIConnection(state) {
    const res = await callLLM(state, 'Trả lời đúng 1 câu ngắn gọn bằng tiếng Việt: Xác nhận kết nối Trợ lý AI WealthPro VN thành công.');
    return res;
  }

  function localSmartAnswer(question, state, metrics) {
    const q = computeQuantAnalysis(state, metrics);
    const t = (question || '').toLowerCase();

    if (/(nghĩa vụ nợ dài hạn|4,5|4.5|nợ|trả nợ|net worth)/.test(t)) {
      return `### Đánh giá Nghĩa vụ Nợ nợ dài hạn nghĩa vụ nợ dài hạn & Tài sản Ròng\n\n- **Tổng Tài sản Gộp (không trùng lặp)**: **${fmtBn(metrics.grossAssets)}**\n- **Trừ Nợ dài hạn nghĩa vụ nợ dài hạn (15–20 năm)**: **-${fmtBn(metrics.totalLiabilities)}**\n- **Tài sản Ròng thực tế (Net Worth)**: **${fmtBn(metrics.netWorth)}** (cộng thêm **+${fmtBn(metrics.totalExpectedProfit)}** lãi DBond đang chạy).\n- **Nhận định**: Vì thời hạn trả rất dài (15–20 năm) và không chịu áp lực trả lãi ngắn hạn, tỷ lệ Nợ/Tổng tài sản chỉ **${q.debtToAsset.toFixed(1)}%** (rất an toàn). Chỉ riêng dòng tiền lãi DBond ~**591 triệu/năm** nếu tái đầu tư lãi kép ở mức 8,5%/năm sau 15 năm sẽ tạo ra quỹ tích lũy vượt xa mốc nợ dài hạn mà không cần thanh lý BĐS.`;
    }
    if (/(đáo hạn|tái đầu tư|dbond|ipa|tnre|dit)/.test(t)) {
      const list = q.upcoming.slice(0, 4).map(u => `- **${u.name}**: Vốn ${fmtBn(u.principal)} + Lãi ${fmtBn(u.expectedProfit)} (Đáo hạn **${u.maturityDate}**, còn ${u.daysLeft} ngày)`).join('\n');
      return `### Chiến lược tái đầu tư DBond sắp đáo hạn\n\nCác khoản đáo hạn gần nhất:\n${list}\n\n**Hiệu suất hiện tại**: DBond bình quân **${q.weightedRate.toFixed(2)}%/năm** (vượt gửi tiết kiệm 12T **+${q.spreadVsBank.toFixed(2)}%**).\n- **65% tái tục thu nhập cố định** ở mức ≥9,5% nhưng nên **chia sang tổ chức phát hành khác IPA**.\n- **20% giải ngân từng phần vào ETF VN30/Diamond** (vì danh mục hiện đang 0% cổ phiếu).\n- **15% dự phòng thanh khoản linh hoạt**.`;
    }
    if (/(ks|rủi ro|trùng|thu hồi)/.test(t)) {
      return `### Kiểm soát Trùng lặp & Tiến độ KS\n\n- **KSFinance**: Vốn ban đầu 2,15 tỷ → đã thu hồi **1,138 tỷ** và chuyển sang DBond (đã trừ ra khỏi KS trong Ma trận để **không bị tính trùng**). Gốc KSFinance còn lại: **1,012 tỷ**.\n- **KS BIG GAIN**: Vốn 100tr → đã thu 11tr → còn lại **89 triệu**.\n- **Tổng KS tính vào tài sản**: **${fmtBn(q.ksTotal)}** (${q.ksShare.toFixed(1)}% Tổng TS Gộp).`;
    }
    return `### Tóm tắt Nhanh từ Bộ máy Phân tích\n\n- **Tổng Tài sản Gộp (chống trùng)**: **${fmtBn(metrics.grossAssets)}** | **Nợ dài hạn (nghĩa vụ nợ dài hạn)**: **-${fmtBn(metrics.totalLiabilities)}** | **Tài sản Ròng**: **${fmtBn(metrics.netWorth)}**.\n- **Hiệu suất DBond**: **${q.weightedRate.toFixed(2)}%/năm** (cao hơn tiết kiệm 12T **+${q.spreadVsBank.toFixed(2)}%**, thực dương **+${q.realYield.toFixed(2)}%** sau CPI), tổng lãi dự kiến **+${fmtBn(q.bondProfit)}**.\n- **Tỷ trọng Cổ phiếu**: Hiện tại **0%** — bạn có thể hỏi thêm về *"Kế hoạch trả nợ dài hạn nghĩa vụ nợ dài hạn"*, *"Tái đầu tư DBond T12–T04"*, hoặc nhập **Gemini API Key** để AI phân tích sâu hơn!`;
  }

  function renderMarkdownSafe(md) {
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const lines = esc(md).split('\n');
    let html = '';
    let inList = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) { if (inList) { html += '</ul>'; inList = false; } continue; }
      const fmt = (txt) => txt.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/`([^`]+)`/g, '<code class="mono">$1</code>');
      if (line.startsWith('### ')) { if (inList) { html += '</ul>'; inList = false; } html += `<h4>${fmt(line.slice(4))}</h4>`; }
      else if (line.startsWith('## ') || line.startsWith('# ')) { if (inList) { html += '</ul>'; inList = false; } html += `<h3>${fmt(line.replace(/^#+\s*/, ''))}</h3>`; }
      else if (/^[-*•]\s+/.test(line) || /^\d+\.\s+/.test(line)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${fmt(line.replace(/^([-*•]|\d+\.)\s+/, ''))}</li>`; }
      else { if (inList) { html += '</ul>'; inList = false; } html += `<p>${fmt(line)}</p>`; }
    }
    if (inList) html += '</ul>';
    return html;
  }

  return { computeQuantAnalysis, buildContextPrompt, callLLM, callChatLLM, testAIConnection, renderMarkdownSafe };
})();
