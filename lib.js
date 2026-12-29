/* 子連れお出かけ診断（都営4路線 ベビーカーお出かけナビ）: 純粋ロジック（ブラウザ・Node.js両対応） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KodureLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* 渋谷駅前観測（P21.pdf 表2）に基づく歩行速度パラメータ */
  var SPEED = {
    STROLLER_MPS: 1.03,      /* ベビーカー平均 1.03 m/s（n=9） */
    STROLLER_SLOW_MPS: 0.80, /* 平均 - 標準偏差(0.23) = 0.80 m/s（混雑・回避時） */
    ADULT_MODEL_MPS: 1.35,   /* 参考文献の一般歩行モデル値 1.35 m/s */
    REAL_ESTATE_MPS: 80 / 60 /* 徒歩分数の一般的な基準 80m/分 ≒ 1.333 m/s */
  };

  /* レーダーチャート5軸の定義（専門略語を使わず平易な言葉で表示） */
  var RADAR_AXES = [
    { key: 'diaper', label: 'おむつ替え', short: 'おむつ替え' },
    { key: 'nursing', label: '授乳・ミルク', short: '授乳・ミルク' },
    { key: 'play', label: '屋内遊び', short: '屋内遊び' },
    { key: 'dining', label: '食事・フードコート', short: '食事' },
    { key: 'elevator', label: '館内エレベーター', short: 'エレベーター' }
  ];

  /* 色覚多様性に配慮した比較シリーズ色（Okabe-Ito ベース） */
  var COMPARE_PALETTE = [
    { stroke: '#0072B2', fill: 'rgba(0, 114, 178, 0.22)', dash: '', name: '青' },
    { stroke: '#D55E00', fill: 'rgba(213, 94, 0, 0.18)', dash: '7,4', name: 'オレンジ' },
    { stroke: '#009E73', fill: 'rgba(0, 158, 115, 0.18)', dash: '2,4', name: '青緑' }
  ];

  /* 公共交通オープンデータセンター 開発者ガイドライン必須通知 */
  var ODPT_CONTACT = (typeof globalThis !== 'undefined' && globalThis.ODPT_CONTACT_LOCAL) || '';
  var ODPT_NOTICE = '本アプリが利用する公共交通データの一部は、公共交通オープンデータセンターにおいて提供されるものです。' +
    '公共交通事業者により提供されたデータを元にしていますが、必ずしも正確・完全なものとは限りません。' +
    '本アプリの表示内容について、公共交通事業者への直接の問合せは行わないでください。' +
    (ODPT_CONTACT ? '本アプリに関するお問い合わせ: ' + ODPT_CONTACT : '');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatMin(m) {
    if (m == null || isNaN(m)) return '--:--';
    var mm = Math.round(m) % (24 * 60);
    if (mm < 0) mm += 24 * 60;
    var h = Math.floor(mm / 60);
    var r = mm % 60;
    return h + ':' + (r < 10 ? '0' : '') + r;
  }

  /* 同じ分数なら「約2分」、幅があるなら「7〜9分」と表示（「2〜2分」を防ぐ） */
  function formatMinRange(a, b) {
    var x = Math.round(a), y = Math.round(b);
    if (x === y) return '約' + x + '分';
    return Math.min(x, y) + '〜' + Math.max(x, y) + '分';
  }

  /* OpenStreetMapの階数表記（例: "-1;0", "-2;-3"）をわかりやすい日本語へ変換 */
  function formatOsmLevel(levelStr) {
    if (!levelStr) return '';
    var parts = String(levelStr).split(/[;,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return '';
    function one(p) {
      if (p === '0') return '地上';
      var n = Number(p);
      if (!isNaN(n)) {
        if (n < 0) return '地下' + Math.abs(n) + '階';
        return '地上' + (n + 1) + '階';
      }
      return p;
    }
    var mapped = parts.map(one);
    if (mapped.length === 1) return mapped[0];
    return mapped[0] + '〜' + mapped[mapped.length - 1];
  }

  /* 出入口名の「南出入口出入口」のような重複を防ぎつつ読みやすく整形 */
  function formatExitTitle(it) {
    if (!it) return '出入口';
    if (it.kind === 'ev') {
      if (it.name) return it.name;
      if (it.ref) return it.ref + (/(出口|出入口|口)$/.test(it.ref) ? '' : '出口') + '付近エレベーター';
      return 'エレベーター';
    }
    if (it.ref) {
      var refLabel = /(出口|出入口|口)$/.test(it.ref) ? it.ref : (it.ref + '出入口');
      if (it.name && it.name.indexOf(it.ref) < 0 && it.name.indexOf('駅') < 0) {
        return refLabel + '（' + it.name + '）';
      }
      return refLabel;
    }
    return it.name || (it.wheelchair === 'yes' ? '段差なし出入口' : '出入口');
  }

  /* 日本の祝日（2026〜2027年・内閣府公表） */
  var JP_HOLIDAYS = {
    '2026-11-03': '文化の日', '2026-11-23': '勤労感謝の日',
    '2027-01-01': '元日', '2027-01-11': '成人の日', '2027-02-11': '建国記念の日',
    '2027-02-23': '天皇誕生日', '2027-03-21': '春分の日', '2027-03-22': '振替休日',
    '2027-04-29': '昭和の日', '2027-05-03': '憲法記念日', '2027-05-04': 'みどりの日',
    '2027-05-05': 'こどもの日', '2027-07-19': '海の日', '2027-08-11': '山の日',
    '2027-09-20': '敬老の日', '2027-09-23': '秋分の日', '2027-10-11': 'スポーツの日',
    '2027-11-03': '文化の日', '2027-11-23': '勤労感謝の日'
  };
  var DOW_JA = ['日', '月', '火', '水', '木', '金', '土'];

  function parseIsoDate(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return { y: y, m: mo, d: d, dow: dt.getDay(), nth: Math.floor((d - 1) / 7) + 1, iso: m[0], md: m[2] + '-' + m[3] };
  }

  function normalizeDayType(v) {
    if (v === 'wd') return 'wd';
    if (v === 'sat') return 'sat';
    return 'sun';
  }

  /* 日付・手動選択・GTFSカレンダーから、地下鉄／都バス／施設それぞれの適用時刻表を一貫解決する */
  function resolveScheduleForDate(dateStr, manualDayType, trainCal, busCal) {
    var p = parseIsoDate(dateStr);
    if (!p) {
      var dt = normalizeDayType(manualDayType);
      var trainSvcM = (dt === 'wd') ? 'wd' : 'we';
      var dayJa = dt === 'wd' ? '平日' : (dt === 'sat' ? '土曜' : '日曜・休日');
      return {
        hasDate: false,
        dateStr: '',
        dayType: dt,
        svc: trainSvcM,
        trainSvc: trainSvcM,
        trainLabel: dt === 'wd' ? '平日時刻表' : '土休日時刻表',
        trainSpecial: false,
        trainOutOfRange: false,
        busDayType: dt,
        busLabel: dt === 'wd' ? '平日時刻表' : (dt === 'sat' ? '土曜時刻表' : '日曜・休日時刻表'),
        busSpecialKind: '',
        busHolidayFallback: false,
        facilitySvc: trainSvcM,
        flatDayType: dt,
        holidayName: '',
        shortLabel: '',
        badgeText: '日付なし（' + dayJa + '）'
      };
    }

    var holidayName = JP_HOLIDAYS[p.iso] || '';
    var dow = p.dow;
    var shortLabel = p.m + '/' + p.d + '（' + DOW_JA[dow] + (holidayName ? '・' + holidayName : '') + '）';

    /* 1. 都営地下鉄の時刻表（Toei-Train-GTFS calendar + calendar_dates 準拠） */
    var trainSvc;
    var trainSpecial = false;
    var trainOutOfRange = false;
    var trainLabel;
    if (trainCal && trainCal.validFrom && trainCal.validTo && p.iso >= trainCal.validFrom && p.iso <= trainCal.validTo) {
      if (trainCal.weDates && trainCal.weDates.indexOf(p.iso) >= 0) {
        trainSvc = 'we';
        if (!holidayName && dow >= 1 && dow <= 5) {
          trainSpecial = true;
          trainLabel = '土休日時刻表（年末年始ダイヤ）';
        } else {
          trainLabel = '土休日時刻表';
        }
      } else if (trainCal.wdDates && trainCal.wdDates.indexOf(p.iso) >= 0) {
        trainSvc = 'wd';
        trainSpecial = true;
        trainLabel = '平日時刻表（特別）';
      } else {
        trainSvc = (dow === 0 || dow === 6) ? 'we' : 'wd';
        trainLabel = trainSvc === 'we' ? '土休日時刻表' : '平日時刻表';
      }
    } else {
      trainOutOfRange = !!(trainCal && trainCal.validFrom && trainCal.validTo && (p.iso < trainCal.validFrom || p.iso > trainCal.validTo));
      var fallbackWe = (dow === 0 || dow === 6 || !!holidayName || p.md === '12-30' || p.md === '12-31');
      trainSvc = fallbackWe ? 'we' : 'wd';
      trainSpecial = (!holidayName && dow >= 1 && dow <= 5 && fallbackWe);
      trainLabel = trainSvc === 'we' ? (trainSpecial ? '土休日時刻表（年末年始参考）' : '土休日時刻表') : '平日時刻表';
    }

    /* 2. 都営バスの時刻表概要（ToeiBus-GTFS calendar + calendar_dates 準拠） */
    var busSp = busCal && busCal.specialDates && busCal.specialDates[p.iso];
    var busDayType;
    var busLabel;
    var busSpecialKind = '';
    var busHolidayFallback = false;
    if (busSp) {
      busSpecialKind = busSp.kind || '';
      if (busSp.kind === 'year_end') {
        busDayType = 'sun';
        busLabel = '年末年始特別時刻表';
      } else if (busSp.kind === 'sun_special') {
        busDayType = 'sun';
        busLabel = '日曜・休日時刻表（年始特別）';
      } else {
        busDayType = 'sun';
        busLabel = '日曜・休日時刻表';
      }
    } else if (holidayName && (!busCal || !busCal.calendarDatesTo || p.iso > busCal.calendarDatesTo)) {
      busDayType = 'sun';
      busHolidayFallback = !!(busCal && busCal.calendarDatesTo && p.iso > busCal.calendarDatesTo);
      busLabel = busHolidayFallback ? '日曜・休日時刻表（祝日参考）' : '日曜・休日時刻表';
    } else if (dow === 0) {
      busDayType = 'sun';
      busLabel = '日曜・休日時刻表';
    } else if (dow === 6) {
      busDayType = 'sat';
      busLabel = '土曜時刻表';
    } else {
      busDayType = 'wd';
      busLabel = '平日時刻表';
    }

    /* 3. 施設・赤ちゃんふらっとの実曜日・祝日区分 */
    var facilitySvc = (dow === 0 || dow === 6 || !!holidayName) ? 'we' : 'wd';
    var flatDayType = (dow === 0 || !!holidayName) ? 'sun' : (dow === 6 ? 'sat' : 'wd');

    /* 4. UIの代表区分（平日 / 土曜 / 日曜・休日）とバッジ表示 */
    var dayType;
    if (trainSvc === 'wd') dayType = 'wd';
    else if (busDayType === 'sat' && !busSp) dayType = 'sat';
    else dayType = 'sun';

    var badgeText;
    if (busSpecialKind === 'year_end') {
      badgeText = shortLabel + ' 地下鉄:' + (trainSvc === 'we' ? '土休日' : '平日') + '／都バス:年末特別';
    } else if (busSpecialKind === 'sun_special') {
      badgeText = shortLabel + ' 日曜・休日（年始特別）';
    } else if (trainSvc === 'we' && busDayType === 'sat') {
      badgeText = shortLabel + ' 土曜（地下鉄:土休日／都バス:土曜）';
    } else if (trainSvc === 'we') {
      badgeText = shortLabel + ' 日曜・休日';
    } else {
      badgeText = shortLabel + ' 平日';
    }
    if (trainOutOfRange) {
      badgeText += ' ※時刻表期間外';
    }

    return {
      hasDate: true,
      dateStr: p.iso,
      dow: dow,
      dowJa: DOW_JA[dow],
      dayType: dayType,
      svc: trainSvc,
      trainSvc: trainSvc,
      trainLabel: trainLabel,
      trainSpecial: trainSpecial,
      trainOutOfRange: trainOutOfRange,
      busDayType: busDayType,
      busLabel: busLabel,
      busSpecialKind: busSpecialKind,
      busHolidayFallback: busHolidayFallback,
      facilitySvc: facilitySvc,
      flatDayType: flatDayType,
      holidayName: holidayName,
      shortLabel: shortLabel,
      badgeText: badgeText
    };
  }

  /* 後方互換ヘルパー：選択した日付から土休日/平日・曜日・祝日名・GTFS反映結果を返す */
  function inferServiceFromDate(dateStr, trainCal, busCal) {
    var p = parseIsoDate(dateStr);
    if (!p) return null;
    return resolveScheduleForDate(dateStr, null, trainCal, busCal);
  }

  /* 都営バスの個別リンクについて、日付・曜日・特別ダイヤ・未収録をGTFSデータから解決する */
  function resolveBusLinkSchedule(busInfo, dirKey, opts) {
    if (!busInfo) return null;
    var o = opts || {};
    var dateStr = o.selectedDate || '';
    var busCal = o.busCal || null;
    var dirObj = busInfo[dirKey] || {};
    var overrides = busInfo.dateOverrides || {};

    /* 1. 日付ごとの明示オーバーライド（年末年始特別ダイヤ・年始2日・祝日・未収録） */
    if (dateStr && overrides[dateStr]) {
      var ov = overrides[dateStr];
      if (ov.missing || !ov.profile) {
        return {
          available: false,
          missing: true,
          missingRoutes: ov.missingRoutes || busInfo.routes || [],
          serviceIds: ov.serviceIds || [],
          scheduleLabel: ov.label || '特別時刻表（元GTFSデータに便が未収録）',
          isSpecial: true,
          isHolidayFallback: false
        };
      }
      var profData = dirObj[ov.profile];
      if (profData) {
        return {
          available: true,
          missing: false,
          profileKey: ov.profile,
          data: profData,
          serviceIds: ov.serviceIds || [],
          scheduleLabel: ov.label || '特別時刻表',
          partialMissingRoutes: ov.partialMissingRoutes || null,
          isSpecial: true,
          isHolidayFallback: false
        };
      }
    }

    /* 2. calendar_dates収録期間外の日本の祝日（2027-02-25以降の祝日）は日曜・休日時刻表で参考計算 */
    var p = parseIsoDate(dateStr);
    if (p) {
      var holName = JP_HOLIDAYS[p.iso] || '';
      if (holName) {
        var isAfterCd = !!(busCal && busCal.calendarDatesTo && p.iso > busCal.calendarDatesTo);
        var sunData = dirObj.sun || dirObj.we || dirObj.wd;
        return {
          available: !!sunData,
          missing: !sunData,
          profileKey: 'sun',
          data: sunData,
          scheduleLabel: isAfterCd
            ? ('日曜・休日時刻表（参考：都バスGTFSの祝日例外は' + busCal.calendarDatesTo + 'まで収録）')
            : '日曜・休日時刻表',
          partialMissingRoutes: null,
          isSpecial: false,
          isHolidayFallback: isAfterCd
        };
      }
      var dowKey = p.dow === 0 ? 'sun' : (p.dow === 6 ? 'sat' : 'wd');
      var dowData = dirObj[dowKey] || dirObj.sun || dirObj.we || dirObj.wd;
      var dowLbl = dowKey === 'wd' ? '平日時刻表' : (dowKey === 'sat' ? '土曜時刻表' : '日曜・休日時刻表');
      return {
        available: !!dowData,
        missing: !dowData,
        profileKey: dowKey,
        data: dowData,
        scheduleLabel: dowLbl,
        partialMissingRoutes: null,
        isSpecial: false,
        isHolidayFallback: false
      };
    }

    /* 3. 日付なし（手動選択：平日 / 土曜 / 日曜・休日） */
    var manKey = normalizeDayType(o.dayType || o.svc);
    var manData = dirObj[manKey] || dirObj.sun || dirObj.we || dirObj.wd;
    var manLbl = manKey === 'wd' ? '平日時刻表' : (manKey === 'sat' ? '土曜時刻表' : '日曜・休日時刻表');
    return {
      available: !!manData,
      missing: !manData,
      profileKey: manKey,
      data: manData,
      scheduleLabel: manLbl,
      partialMissingRoutes: null,
      isSpecial: false,
      isHolidayFallback: false
    };
  }

  /* 施設が選択日付 dateStr に休館（または休館の可能性）に当たるかを公式データから判定 */
  function checkDestClosedOnDate(dest, dateStr) {
    var ci = dest && dest.closedInfo;
    if (!dest) return { closed: false, kind: 'unknown', label: '' };
    if (!dateStr) {
      if (dest.badges && dest.badges.longClosed) {
        return { closed: true, kind: 'long', label: '長期休館中（2026/10/1〜2027/4/22）' };
      }
      return { closed: false, kind: ci && ci.text ? 'info' : 'unknown', label: ci ? ci.text : '' };
    }
    var p = parseIsoDate(dateStr);
    if (!p) return { closed: false, kind: 'unknown', label: '' };
    var holName = JP_HOLIDAYS[p.iso] || '';
    var dateLabel = p.m + '/' + p.d + '（' + DOW_JA[p.dow] + '）';

    if (!ci || !ci.text) return { closed: false, kind: 'unknown', label: '' };

    /* 1. 具体的な全館休館日（設備点検など） */
    if (ci.specificDates && ci.specificDates.indexOf(p.iso) >= 0) {
      return { closed: true, kind: 'date', label: dateLabel + 'は全館休館予定（' + ci.text + '）' };
    }

    /* 2. 休館期間（YYYY-MM-DD または MM-DD、年またぎ12/29〜1/3対応） */
    if (ci.dateRanges && ci.dateRanges.length) {
      for (var ri = 0; ri < ci.dateRanges.length; ri++) {
        var r = ci.dateRanges[ri];
        var s = r[0], e = r[1];
        if (s.length === 10 && e.length === 10) {
          if (p.iso >= s && p.iso <= e) {
            return { closed: true, kind: dest.badges.longClosed ? 'long' : 'date', label: dateLabel + 'は休館期間（' + ci.text + '）' };
          }
        } else if (s.length === 5 && e.length === 5) {
          var inMd = (s <= e) ? (p.md >= s && p.md <= e) : (p.md >= s || p.md <= e);
          if (inMd) {
            return { closed: true, kind: 'date', label: dateLabel + 'は休館期間（' + ci.text + '）' };
          }
        }
      }
    }

    /* 3. 年末年始休（具体日付記載なし） */
    if (ci.nenmatsu && (p.md >= '12-29' || p.md <= '01-03')) {
      return { closed: true, kind: 'nenmatsu', label: dateLabel + 'は年末年始休の可能性（' + ci.text + '）' };
    }

    /* 4. 祝日休館（こどもの日5/5は開館の例外に対応） */
    if (holName && ci.holidayClosed) {
      var exemptMay5 = (p.md === '05-05') && (ci.text.indexOf('こどもの日') >= 0 || ci.text.indexOf('5/5除く') >= 0);
      if (!exemptMay5) {
        return { closed: true, kind: 'holiday', label: dateLabel + 'は祝日休館（' + ci.text + '）' };
      }
    }

    /* 5. 毎週の定休日・第N曜日定休 */
    var hitDow = ci.weekdays && ci.weekdays.indexOf(p.dow) >= 0;
    var hitNth = false;
    if (ci.nthWeekdays && ci.nthWeekdays.length) {
      for (var ni = 0; ni < ci.nthWeekdays.length; ni++) {
        if (ci.nthWeekdays[ni][0] === p.nth && ci.nthWeekdays[ni][1] === p.dow) { hitNth = true; break; }
      }
    }
    if (hitDow || hitNth) {
      if (holName && ci.shiftHoliday) {
        return { closed: false, kind: 'holiday_open', label: dateLabel + 'は祝日のため開館・翌日休館の可能性（' + ci.text + '）' };
      }
      return { closed: true, kind: 'weekday', label: dateLabel + 'は定休日の可能性（' + ci.text + '）' };
    }

    /* 6. 前日が祝日の振替休館（月曜定休で前日の月曜が祝日だった火曜など） */
    if (ci.shiftHoliday && ci.weekdays && ci.weekdays.length) {
      var prevDt = new Date(p.y, p.m - 1, p.d - 1);
      var prevIso = prevDt.getFullYear() + '-' + ('0' + (prevDt.getMonth() + 1)).slice(-2) + '-' + ('0' + prevDt.getDate()).slice(-2);
      if (JP_HOLIDAYS[prevIso] && ci.weekdays.indexOf(prevDt.getDay()) >= 0) {
        return { closed: true, kind: 'weekday', label: dateLabel + 'は祝日の翌日のため休館の可能性（' + ci.text + '）' };
      }
    }

    return { closed: false, kind: 'ok', label: '' };
  }

  function median(arr) {
    if (!arr || !arr.length) return null;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
  }

  function lowerBound(arr, target) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /* 同じ駅名の都営他路線駅コード一覧を返す（例: 新宿 S-01 -> ['S-01', 'E-27']） */
  function getSameNameStationCodes(appData, code) {
    var st = appData && appData.stations && appData.stations[code];
    if (!st) return code ? [code] : [];
    var out = [code];
    Object.keys(appData.stations).forEach(function (c) {
      if (c !== code && appData.stations[c].name === st.name) {
        out.push(c);
      }
    });
    return out;
  }

  function stopCodeNum(code) {
    var m = /-(\d+)$/.exec(String(code || ''));
    return m ? +m[1] : 0;
  }

  /* 乗車区間の進行方向符号（+1 / -1）を算出（大江戸線ループ E-28⇄E-01 も正確に処理） */
  function calcRideDirSign(line, stops, boardPos, alightPos) {
    if (!stops || boardPos < 0 || alightPos <= boardPos) return 0;
    if (line === 'E') {
      var s0 = stops[boardPos];
      var s1 = stops[boardPos + 1];
      if (s0 === 'E-28' && s1 === 'E-01') return 1;
      if (s0 === 'E-01' && s1 === 'E-28') return -1;
      var dn = stopCodeNum(s1) - stopCodeNum(s0);
      return dn > 0 ? 1 : (dn < 0 ? -1 : 0);
    }
    var diff = stopCodeNum(stops[alightPos]) - stopCodeNum(stops[boardPos]);
    return diff > 0 ? 1 : (diff < 0 ? -1 : 0);
  }

  /* 乗車レグから方面キー（a_oshiage / i_meguro / s_shinjuku / e_hikarigaoka 等）を返す */
  function resolveRideDirKey(ride) {
    if (!ride || !ride.line) return '';
    var sign = ride.dirSign;
    if (!sign) {
      if (ride.line === 'E') {
        if (ride.from === 'E-28' && ride.to === 'E-01') sign = 1;
        else if (ride.from === 'E-01' && ride.to === 'E-28') sign = -1;
        else sign = stopCodeNum(ride.to) - stopCodeNum(ride.from);
      } else {
        sign = stopCodeNum(ride.to) - stopCodeNum(ride.from);
      }
    }
    if (!sign) return '';
    if (ride.line === 'A') return sign > 0 ? 'a_oshiage' : 'a_nishimagome';
    if (ride.line === 'I') return sign > 0 ? 'i_nishitakashimadaira' : 'i_meguro';
    if (ride.line === 'S') return sign > 0 ? 's_motoyawata' : 's_shinjuku';
    if (ride.line === 'E') return sign > 0 ? 'e_hikarigaoka' : 'e_daimon';
    return '';
  }

  var LINE_SHORT_JA = { A: '浅草線', I: '三田線', S: '新宿線', E: '大江戸線' };

  /* 当日もちあるきメモ向け：駅のエレベーター案内を乗る・降りる方面に合わせて解決する（途中省略なし） */
  function resolveStationEvForMemo(station, role, ride) {
    if (!station) return null;
    var eg = station.evGuide || {};
    var bf = station.bf || {};
    var mp = eg.memoProfile || null;
    var dirKey = resolveRideDirKey(ride);
    var roleLbl = role === 'board' ? '【乗る】' : (role === 'alight' ? '【降りる】' : '');
    var lineShort = LINE_SHORT_JA[station.line] || station.line;

    var dirLabel = '';
    var exits = [];
    var groundText = '';
    var platformText = '';
    var dirUnconfirmed = false;
    var unconfirmedReason = '';

    if (mp) {
      if (mp.mode === 'by_dir' && mp.dirs) {
        var entry = dirKey && mp.dirs[dirKey] ? mp.dirs[dirKey] : null;
        if (entry) {
          dirLabel = entry.dirLabel || '';
          exits = (entry.exits || []).slice();
          groundText = entry.groundText || '';
          platformText = entry.platformText || '';
          dirUnconfirmed = !!entry.dirUnconfirmed;
          unconfirmedReason = entry.unconfirmedReason || '';
        } else {
          /* 方面が与えられない場合は全方面を並べて明示 */
          var dKeys = Object.keys(mp.dirs);
          var gAll = [];
          var pAll = [];
          dKeys.forEach(function (dk) {
            var it = mp.dirs[dk];
            (it.exits || []).forEach(function (ex) { if (exits.indexOf(ex) < 0) exits.push(ex); });
            gAll.push((it.dirLabel ? it.dirLabel + '：' : '') + it.groundText);
            pAll.push((it.dirLabel ? it.dirLabel + '：' : '') + it.platformText);
          });
          groundText = gAll.join(' ／ ');
          platformText = pAll.join(' ／ ');
          dirUnconfirmed = true;
          unconfirmedReason = '利用する方面に合わせて出口・ホームを確認';
        }
      } else if (mp.mode === 'by_role') {
        var rEntry = (role === 'board' && mp.board) ? mp.board : (mp.alight || mp.board);
        if (rEntry) {
          exits = (rEntry.exits || []).slice();
          groundText = rEntry.groundText || '';
          platformText = rEntry.platformText || '';
          dirUnconfirmed = !!rEntry.dirUnconfirmed;
          unconfirmedReason = rEntry.unconfirmedReason || '';
        }
      } else {
        exits = (mp.exits || []).slice();
        groundText = mp.groundText || '';
        platformText = mp.platformText || '';
        dirUnconfirmed = mp.mode === 'dir_unconfirmed';
        unconfirmedReason = mp.unconfirmedReason || '';
      }
    } else {
      exits = (eg.ground || []).map(function (g) { return g.exit; }).filter(Boolean);
      groundText = exits.join('・') || '要確認';
      platformText = bf.sameFloorPlatform
        ? '改札とホームは同じ階（EV不要）'
        : ((eg.platform || []).map(function (p) { return p.pos; }).filter(Boolean).join(' ／ ') || '改札↔ホームのエレベーターあり（号車位置は未確認）');
    }

    var groundPart = (/^(?:地上と改札は同じ階|1階改札)/.test(groundText))
      ? groundText
      : ('地上口 ' + (groundText || '要確認'));
    var unconfSuffix = unconfirmedReason ? ('（※' + unconfirmedReason + '）') : '';
    var header = roleLbl + station.name + '（' + lineShort + (dirLabel ? '・' + dirLabel : '') + '）：';
    var lineText = header + groundPart + ' ／ ' + platformText + unconfSuffix;

    return {
      code: station.code,
      role: role,
      dirKey: dirKey,
      dirLabel: dirLabel,
      exits: exits,
      groundText: groundText,
      platformText: platformText,
      dirUnconfirmed: dirUnconfirmed,
      unconfirmedReason: unconfirmedReason,
      lineText: lineText
    };
  }

  /* 当日もちあるきメモ向け：乗り換え手順（出口・エレベーター番号・改札・号車）を省略せず生成 */
  function resolveTransferForMemo(leg, stations, nextRide) {
    if (!leg || leg.type !== 'transfer') return '';
    var stFrom = stations && stations[leg.from];
    var stTo = stations && stations[leg.to];
    var fromName = stFrom ? stFrom.name : leg.from;
    var toName = stTo ? stTo.name : leg.to;
    var xName = (leg.from !== leg.to && fromName !== toName) ? (fromName + '〜' + toName) : fromName;

    var g = leg.guide;
    if (!g) {
      return '【乗換】' + xName + '：' + (leg.note || 'ホーム移動');
    }

    var tags = [];
    if (g.evOnlyUnconfirmed) tags.push('EVのみ未確認・階段昇降機');
    else tags.push('EV' + g.evCount + '回');
    if (g.ground === 'yes') tags.push('地上移動あり');
    else if (g.ground === 'no') tags.push('地下移動');
    if (g.outsideGate === 'yes') tags.push(g.needsStaff ? '駅員に申告して改札外' : '改札外');
    else if (g.outsideGate === 'no') tags.push('改札内');
    else tags.push('改札通過手順未確認');

    var routeText = g.memoRoute || (g.steps || []).map(function (s) { return s.text; }).join(' → ');
    /* 三田（浅草線→三田線）は次に乗る方面に合わせて地下2階3番線／地下3階4番線をピンポイント表示 */
    if (leg.from === 'A-08' && leg.to === 'I-04' && nextRide && nextRide.line === 'I') {
      var nextDir = resolveRideDirKey(nextRide);
      if (nextDir === 'i_nishitakashimadaira') {
        routeText = routeText.replace(
          '目黒方面は地下2階3番線・西高島平方面は地下3階4番線',
          '西高島平方面は地下3階4番線'
        );
      } else if (nextDir === 'i_meguro') {
        routeText = routeText.replace(
          '目黒方面は地下2階3番線・西高島平方面は地下3階4番線',
          '目黒方面は地下2階3番線'
        );
      }
    }

    return '【乗換】' + xName + '（' + tags.join('／') + '）：' + routeText;
  }

  /* 乗換ペアと前後の乗車区間から、公開資料調査に基づく正確な方面別道順ガイド・EV回数を選ぶ */
  function resolveTransferRouteGuide(xferDef, fromCode, toCode, prevRide, nextRide) {
    if (!xferDef || !xferDef.routes || !xferDef.routes.length) return null;
    var routes = xferDef.routes;
    var pairSet = {};
    pairSet[fromCode] = true;
    pairSet[toCode] = true;

    function dirFromLine(lineCode) {
      /* 乗車区間の駅番号の増減（+1: 番号増加方向 / -1: 番号減少方向 / 0: 不明） */
      if (prevRide && prevRide.line === lineCode) {
        var d1 = stopCodeNum(prevRide.to) - stopCodeNum(prevRide.from);
        if (d1 !== 0) return d1 > 0 ? 1 : -1;
      }
      if (nextRide && nextRide.line === lineCode) {
        var d2 = stopCodeNum(nextRide.to) - stopCodeNum(nextRide.from);
        if (d2 !== 0) return d2 > 0 ? 1 : -1;
      }
      return 0;
    }

    var wantedTag = 'all';
    if (pairSet['S-01'] && pairSet['E-27']) {
      if (fromCode === 'S-01') {
        var sDir = dirFromLine('S');
        wantedTag = sDir > 0 ? 's_east' : 's_west';
      } else {
        wantedTag = 'all';
      }
    } else if (pairSet['I-10'] && pairSet['S-06']) {
      var sjDir = dirFromLine('S');
      wantedTag = sjDir > 0 ? 's_motoyawata' : 's_shinjuku';
    } else if (pairSet['A-09'] && pairSet['E-20']) {
      var aDirD = dirFromLine('A');
      wantedTag = aDirD >= 0 ? 'a_oshiage' : 'a_nishimagome';
    } else if (pairSet['I-12'] && pairSet['E-07']) {
      var iDirK = dirFromLine('I');
      wantedTag = iDirK < 0 ? 'i_meguro' : 'i_nishitakashimadaira';
    } else if (pairSet['A-17'] && pairSet['E-11']) {
      var aDirKu = dirFromLine('A');
      wantedTag = aDirKu >= 0 ? 'a_oshiage' : 'a_nishimagome';
    } else if (pairSet['A-15'] && pairSet['S-09']) {
      var aDirH = dirFromLine('A');
      wantedTag = aDirH < 0 ? 'a_nishimagome' : 'a_oshiage';
    } else {
      wantedTag = 'all';
    }

    /* 向き（from->to または双方向 both->both）と dirTag が完全一致するものを優先 */
    var matched = null;
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      var dirOk = (r.from === 'both' || (r.from === fromCode && r.to === toCode));
      if (dirOk && r.dirTag === wantedTag) { matched = r; break; }
    }
    if (!matched) {
      for (var j = 0; j < routes.length; j++) {
        var r2 = routes[j];
        if (r2.from === 'both' || (r2.from === fromCode && r2.to === toCode)) { matched = r2; break; }
      }
    }
    return matched || routes[0];
  }

  /* ---------- GTFS 時刻表インデックス & 経路探索 ---------- */

  function lineCodeToId(line) {
    if (line === 'A') return 0;
    if (line === 'I') return 1;
    if (line === 'S') return 2;
    if (line === 'E') return 3;
    return -1;
  }

  function buildTimetableIndex(timetable, transfers, stations) {
    var xferMap = {};
    var xferByPair = {};
    var noPlatformEvSet = { 'A-07': true, 'A-06': true };
    if (stations) {
      noPlatformEvSet = {};
      Object.keys(stations).forEach(function (code) {
        var bf = stations[code] && stations[code].bf;
        if (bf && (bf.noPlatformEv || bf.stairLift)) {
          noPlatformEvSet[code] = true;
        }
      });
    }

    var codeToId = {};
    var idToCode = [];
    function internCode(code) {
      var id = codeToId[code];
      if (id == null) {
        id = idToCode.length;
        codeToId[code] = id;
        idToCode.push(code);
      }
      return id;
    }

    if (stations) {
      Object.keys(stations).forEach(internCode);
    }

    (transfers || []).forEach(function (t) {
      internCode(t.a);
      internCode(t.b);
      if (!xferMap[t.a]) xferMap[t.a] = [];
      if (!xferMap[t.b]) xferMap[t.b] = [];
      var baseObj = {
        distM: t.distM,
        baseMin: t.baseMin,
        ground: t.ground,
        outsideGate: t.outsideGate || 'unknown',
        needsStaff: !!t.needsStaff,
        stepFreeUnconfirmed: !!t.stepFreeUnconfirmed,
        evCount: t.evCount != null ? t.evCount : 2,
        sameName: !!t.sameName,
        note: t.note,
        routes: t.routes || []
      };
      xferMap[t.a].push(Object.assign({ to: t.b }, baseObj));
      xferMap[t.b].push(Object.assign({ to: t.a }, baseObj));
      xferByPair[t.a + '|' + t.b] = t;
      xferByPair[t.b + '|' + t.a] = t;
    });

    ['wd', 'we'].forEach(function (svc) {
      var pats = (timetable.patterns && timetable.patterns[svc]) || [];
      for (var i = 0; i < pats.length; i++) {
        var stArr = pats[i].s;
        for (var j = 0; j < stArr.length; j++) internCode(stArr[j]);
      }
    });

    var N = idToCode.length;
    var idCodeNum = new Int16Array(N);
    var noPfEvById = new Uint8Array(N);
    for (var si = 0; si < N; si++) {
      var sc = idToCode[si];
      idCodeNum[si] = stopCodeNum(sc);
      if (noPlatformEvSet[sc]) noPfEvById[si] = 1;
    }

    var xferById = new Array(N);
    for (var xi = 0; xi < N; xi++) {
      var xlist = xferMap[idToCode[xi]];
      if (!xlist || !xlist.length) {
        xferById[xi] = null;
      } else {
        var fromC = idToCode[xi];
        xferById[xi] = xlist.map(function (xf) {
          var toC = xf.to;
          return {
            toId: codeToId[toC],
            from: fromC,
            to: toC,
            distM: xf.distM,
            baseMin: xf.baseMin,
            ground: xf.ground,
            groundBool: xf.ground === true,
            groundStatus: xf.ground === true ? 'yes' : (xf.ground === 'unknown' ? 'unknown' : 'no'),
            outsideGate: xf.outsideGate,
            needsStaff: xf.needsStaff,
            stepFreeUnconfirmed: xf.stepFreeUnconfirmed,
            evCount: xf.evCount != null ? xf.evCount : 2,
            sameName: xf.sameName,
            note: xf.note,
            pairKey: fromC + '|' + toC,
            revPairKey: toC + '|' + fromC,
            isKasugaToE07: fromC === 'I-12' && toC === 'E-07',
            isHigashiToS09: fromC === 'A-15' && toC === 'S-09'
          };
        });
      }
    }

    var maxPats = 0;
    var bySvc = {};
    ['wd', 'we'].forEach(function (svc) {
      var pats = (timetable.patterns && timetable.patterns[svc]) || [];
      if (pats.length > maxPats) maxPats = pats.length;
      var stopPats = {};
      var tmpPatIdx = new Array(N);
      var tmpPatPos = new Array(N);
      var tmpDepSets = new Array(N);
      for (var k = 0; k < N; k++) {
        tmpPatIdx[k] = [];
        tmpPatPos[k] = [];
        tmpDepSets[k] = [];
      }

      var fastPats = new Array(pats.length);
      for (var idx = 0; idx < pats.length; idx++) {
        var pat = pats[idx];
        var stops = pat.s;
        var slen = stops.length;
        var stopIds = new Int16Array(slen);
        var arrOffs = new Int16Array(slen);
        var rawDepOffs = pat.p || pat.a;
        var depOffs = new Int16Array(slen);
        var deps = new Int16Array(pat.d.length);
        for (var d = 0; d < pat.d.length; d++) deps[d] = pat.d[d];

        for (var pos = 0; pos < slen; pos++) {
          var code = stops[pos];
          var sid = codeToId[code];
          stopIds[pos] = sid;
          arrOffs[pos] = pat.a[pos];
          depOffs[pos] = rawDepOffs[pos];
          if (!stopPats[code]) stopPats[code] = [];
          stopPats[code].push({ patIdx: idx, pos: pos });
          tmpPatIdx[sid].push(idx);
          tmpPatPos[sid].push(pos);
          if (pos < slen - 1) {
            var dOff = rawDepOffs[pos];
            var dList = tmpDepSets[sid];
            for (var di = 0; di < deps.length; di++) {
              dList.push(deps[di] + dOff);
            }
          }
        }

        fastPats[idx] = {
          stopIds: stopIds,
          arrOffs: arrOffs,
          depOffs: depOffs,
          deps: deps,
          line: pat.l,
          lineId: lineCodeToId(pat.l),
          headsign: pat.h,
          patDir: slen >= 2 ? (idCodeNum[stopIds[slen - 1]] - idCodeNum[stopIds[0]]) : 0,
          rawStops: stops
        };
      }

      var stopPatIdx = new Array(N);
      var stopPatPos = new Array(N);
      var departMinsById = new Array(N);
      for (var stId = 0; stId < N; stId++) {
        stopPatIdx[stId] = Int16Array.from(tmpPatIdx[stId]);
        stopPatPos[stId] = Int16Array.from(tmpPatPos[stId]);
        var dArr = tmpDepSets[stId];
        if (dArr.length) {
          dArr.sort(function (a, b) { return a - b; });
          var uniq = [dArr[0]];
          for (var u = 1; u < dArr.length; u++) {
            if (dArr[u] !== dArr[u - 1]) uniq.push(dArr[u]);
          }
          departMinsById[stId] = Int16Array.from(uniq);
        } else {
          departMinsById[stId] = new Int16Array(0);
        }
      }

      bySvc[svc] = {
        pats: pats,
        stopPats: stopPats,
        fastPats: fastPats,
        stopPatIdx: stopPatIdx,
        stopPatPos: stopPatPos,
        departMinsById: departMinsById
      };
    });

    var patBufLen = Math.max(1, maxPats);
    var scratch = {
      bestAny: new Int32Array(N),
      roundArr: [new Int32Array(N), new Int32Array(N), new Int32Array(N), new Int32Array(N)],
      pType: new Int8Array(4 * N),
      pFrom: new Int16Array(4 * N),
      pPatOrXf: new Int16Array(4 * N),
      pBoardPos: new Int16Array(4 * N),
      pAlightPos: new Int16Array(4 * N),
      pDep: new Int32Array(4 * N),
      pPrevRound: new Int8Array(4 * N),
      pExtraMin: new Int16Array(4 * N),
      pExtraEv: new Int8Array(4 * N),
      pUnconf: new Uint8Array(4 * N),
      pEvCnt: new Int8Array(4 * N),
      pDur: new Int16Array(4 * N),
      marked: new Int16Array(N),
      nextMarked: new Int16Array(N),
      inNextMarked: new Uint8Array(N),
      patEarliest: new Int16Array(patBufLen),
      patMaxTgt: new Int16Array(patBufLen),
      touchedTgtPats: new Int16Array(patBufLen),
      bestXfer: new Int8Array(N)
    };
    scratch.patEarliest.fill(-1);
    scratch.patMaxTgt.fill(-1);

    return {
      bySvc: bySvc,
      xferMap: xferMap,
      xferByPair: xferByPair,
      noPlatformEvSet: noPlatformEvSet,
      N: N,
      codeToId: codeToId,
      idToCode: idToCode,
      idCodeNum: idCodeNum,
      noPfEvById: noPfEvById,
      xferById: xferById,
      idE28: codeToId['E-28'] != null ? codeToId['E-28'] : -1,
      idI12: codeToId['I-12'] != null ? codeToId['I-12'] : -1,
      idE07: codeToId['E-07'] != null ? codeToId['E-07'] : -1,
      idA15: codeToId['A-15'] != null ? codeToId['A-15'] : -1,
      idS09: codeToId['S-09'] != null ? codeToId['S-09'] : -1,
      _scratch: scratch
    };
  }

  /* 1回の出発時刻 depMin に対する、都営4路線内の最短到着経路（最大2回乗換 = 3乗車）をRAPTOR方式で探索。
     evParam は数値（従来の2回分乗換余裕・互換用）または { evWaitPerUse, avoidUnconfirmedEv } を受け付ける。
     各乗換駅の調査済みEV回数（森下1回・春日2/4回・蔵前3回・三田4回・新橋汐留4回等）と方面別制約を正確に反映する。 */
  function planSubwayTrip(index, svc, fromCode, toCodeOrList, depMin, evParam) {
    if (!fromCode || !toCodeOrList) return null;
    var targets = Array.isArray(toCodeOrList) ? toCodeOrList : [toCodeOrList];
    if (!targets.length) return null;
    if (targets.indexOf(fromCode) >= 0) {
      return {
        from: fromCode, to: fromCode, depMin: depMin, firstTrainDep: depMin, arrMin: depMin,
        totalMin: 0, rideMin: 0, waitMin: 0, xferMin: 0, transfers: 0, legs: []
      };
    }
    var svcData = index.bySvc[svc];
    if (!svcData) return null;

    var fromId = index.codeToId[fromCode];
    if (fromId == null) return null;
    var targetIds = [];
    for (var ti0 = 0; ti0 < targets.length; ti0++) {
      var tid0 = index.codeToId[targets[ti0]];
      if (tid0 != null) targetIds.push(tid0);
    }
    if (!targetIds.length) return null;

    var evPerUse = 0;
    var avoidUnconfirmed = false;
    var excludeXferPairs = null;
    if (evParam && typeof evParam === 'object') {
      evPerUse = Math.max(0, evParam.evWaitPerUse || 0);
      avoidUnconfirmed = !!evParam.avoidUnconfirmedEv;
      excludeXferPairs = evParam.excludeXferPairs || null;
    } else if (typeof evParam === 'number' && evParam > 0) {
      evPerUse = evParam / 2;
      avoidUnconfirmed = false;
    }

    var N = index.N;
    var idToCode = index.idToCode;
    var idCodeNum = index.idCodeNum;
    var noPfEvById = index.noPfEvById;
    var xferById = index.xferById;
    var xferByPair = index.xferByPair || {};
    var fastPats = svcData.fastPats;
    var stopPatIdx = svcData.stopPatIdx;
    var stopPatPos = svcData.stopPatPos;
    var idE28 = index.idE28;
    var idI12 = index.idI12;
    var idE07 = index.idE07;
    var idA15 = index.idA15;
    var idS09 = index.idS09;

    var sc = index._scratch;
    var bestAny = sc.bestAny;
    var roundArr = sc.roundArr;
    var pType = sc.pType;
    var pFrom = sc.pFrom;
    var pPatOrXf = sc.pPatOrXf;
    var pBoardPos = sc.pBoardPos;
    var pAlightPos = sc.pAlightPos;
    var pDep = sc.pDep;
    var pPrevRound = sc.pPrevRound;
    var pExtraMin = sc.pExtraMin;
    var pExtraEv = sc.pExtraEv;
    var pUnconf = sc.pUnconf;
    var pEvCnt = sc.pEvCnt;
    var pDur = sc.pDur;
    var marked = sc.marked;
    var nextMarked = sc.nextMarked;
    var inNextMarked = sc.inNextMarked;
    var patEarliest = sc.patEarliest;
    var patMaxTgt = sc.patMaxTgt;
    var touchedTgtPats = sc.touchedTgtPats;

    var sameLineXferAdd = 2 + Math.round(evPerUse * 0.8);
    var kasugaExtraMin = Math.round(2 * evPerUse);
    var INF = 1000000000;

    /* ラウンド k=3 で目的駅を含まないパターンを丸ごとスキップするため、目的駅を含むパターンの最大位置を記録 */
    var touchedTgtLen = 0;
    for (var tt = 0; tt < targetIds.length; tt++) {
      var tId = targetIds[tt];
      var tPats = stopPatIdx[tId];
      var tPos = stopPatPos[tId];
      for (var tp = 0, tplen = tPats.length; tp < tplen; tp++) {
        var pid = tPats[tp];
        var ppos = tPos[tp];
        if (patMaxTgt[pid] < 0) {
          touchedTgtPats[touchedTgtLen++] = pid;
          patMaxTgt[pid] = ppos;
        } else if (ppos > patMaxTgt[pid]) {
          patMaxTgt[pid] = ppos;
        }
      }
    }

    function runSearch(skipUnconfirmedEv) {
      bestAny.fill(INF);
      roundArr[0].fill(INF);
      bestAny[fromId] = depMin;
      roundArr[0][fromId] = depMin;

      marked[0] = fromId;
      var markedLen = 1;
      var reachedRound = 0;

      for (var k = 1; k <= 3; k++) {
        var prevArr = roundArr[k - 1];
        var curArr = roundArr[k];
        curArr.fill(INF);
        var curBase = k * N;
        var prevBase = (k - 1) * N;
        var nextMarkedLen = 0;

        var minPat = 1000000;
        var maxPat = -1;
        for (var mi = 0; mi < markedLen; mi++) {
          var stId = marked[mi];
          var spIdx = stopPatIdx[stId];
          var spPos = stopPatPos[stId];
          for (var ei = 0, elen = spIdx.length; ei < elen; ei++) {
            var pIdx = spIdx[ei];
            var pPos = spPos[ei];
            var curE = patEarliest[pIdx];
            if (curE < 0 || pPos < curE) {
              patEarliest[pIdx] = pPos;
              if (pIdx < minPat) minPat = pIdx;
              if (pIdx > maxPat) maxPat = pIdx;
            }
          }
        }

        var isLastRound = (k === 3);
        for (var patIdx = minPat; patIdx <= maxPat; patIdx++) {
          var startPos = patEarliest[patIdx];
          if (startPos < 0) continue;
          patEarliest[patIdx] = -1;

          var pat = fastPats[patIdx];
          var stopIds = pat.stopIds;
          var endPos = stopIds.length - 1;
          if (isLastRound) {
            var maxTgtPos = patMaxTgt[patIdx];
            if (maxTgtPos <= startPos) continue;
            if (maxTgtPos < endPos) endPos = maxTgtPos;
          }

          var arrOffs = pat.arrOffs;
          var depOffs = pat.depOffs;
          var deps = pat.deps;
          var depsLen = deps.length;
          var patDir = pat.patDir;
          var patLineId = pat.lineId;

          var boardTripDep = -1;
          var boardPos = -1;
          var boardTime = -1;
          var boardId = -1;
          var boardExtraXferMin = 0;
          var boardExtraXferEv = 0;
          var boardUnconfirmedEv = 0;

          for (var pos = startPos; pos <= endPos; pos++) {
            var c = stopIds[pos];

            if (boardTripDep >= 0 && pos > boardPos) {
              var arrT = boardTripDep + arrOffs[pos];
              if (arrT < bestAny[c]) {
                bestAny[c] = arrT;
                curArr[c] = arrT;
                var slot = curBase + c;
                pType[slot] = 1;
                pFrom[slot] = boardId;
                pPatOrXf[slot] = patIdx;
                pBoardPos[slot] = boardPos;
                pAlightPos[slot] = pos;
                pDep[slot] = boardTime;
                pPrevRound[slot] = k - 1;
                pExtraMin[slot] = boardExtraXferMin;
                pExtraEv[slot] = boardExtraXferEv;
                pUnconf[slot] = boardUnconfirmedEv;
                if (!inNextMarked[c]) {
                  inNextMarked[c] = 1;
                  nextMarked[nextMarkedLen++] = c;
                }
              }
            }

            var pArrT = prevArr[c];
            if (pArrT < INF) {
              var readyT = pArrT;
              var addXferMin = 0;
              var addXferEv = 0;
              var unconfEv = 0;

              if (k > 1) {
                var pSlot = prevBase + c;
                var pt = pType[pSlot];
                if (pt === 1) {
                  if (skipUnconfirmedEv && noPfEvById[c]) continue;
                  if (fastPats[pPatOrXf[pSlot]].lineId === patLineId && c !== idE28) {
                    var prevRideDir = idCodeNum[c] - idCodeNum[pFrom[pSlot]];
                    if (prevRideDir * patDir < 0) continue;
                  }
                  readyT += sameLineXferAdd;
                } else if (pt === 2) {
                  if (c === idI12 && pFrom[pSlot] === idE07 && patDir < 0 && evPerUse > 0) {
                    addXferEv = 2;
                    addXferMin = kasugaExtraMin;
                    readyT += addXferMin;
                  }
                  if (c === idA15 && pFrom[pSlot] === idS09 && patDir < 0) {
                    unconfEv = 1;
                    if (skipUnconfirmedEv) continue;
                  }
                }
              }

              var needTripDep = readyT - depOffs[pos];
              var lo = 0, hi = depsLen;
              while (lo < hi) {
                var mid = (lo + hi) >> 1;
                if (deps[mid] < needTripDep) lo = mid + 1;
                else hi = mid;
              }
              if (lo < depsLen) {
                var candTripDep = deps[lo];
                if (boardTripDep < 0 || candTripDep < boardTripDep) {
                  boardTripDep = candTripDep;
                  boardPos = pos;
                  boardTime = candTripDep + depOffs[pos];
                  boardId = c;
                  boardExtraXferMin = addXferMin;
                  boardExtraXferEv = addXferEv;
                  boardUnconfirmedEv = unconfEv;
                }
              }
            }
          }
        }

        /* 異路線連絡乗換を展開（次の乗車につなぐため。最終ラウンド k=3 では末尾乗換を展開しない） */
        if (k < 3) {
          var rideCountCur = nextMarkedLen;
          for (var ri = 0; ri < rideCountCur; ri++) {
            var rc = nextMarked[ri];
            var xfers = xferById[rc];
            if (!xfers) continue;
            var baseArr = curArr[rc];
            var rcSlot = curBase + rc;
            var inRideFromNum = pType[rcSlot] === 1 ? idCodeNum[pFrom[rcSlot]] : -1;

            for (var xi = 0, xlen = xfers.length; xi < xlen; xi++) {
              var xf = xfers[xi];
              if (excludeXferPairs && (excludeXferPairs[xf.pairKey] || excludeXferPairs[xf.revPairKey])) {
                continue;
              }
              var evCnt = xf.evCount;
              var inUnconfEv = 0;

              if (xf.isKasugaToE07 && inRideFromNum > 12) {
                evCnt = 4;
              }
              if (xf.isHigashiToS09 && inRideFromNum > 15) {
                inUnconfEv = 1;
                if (skipUnconfirmedEv) continue;
              }

              var xferDur = xf.baseMin + Math.round(evCnt * evPerUse);
              var arrAtTarget = baseArr + xferDur;
              var toId = xf.toId;
              if (arrAtTarget < bestAny[toId]) {
                bestAny[toId] = arrAtTarget;
                curArr[toId] = arrAtTarget;
                var tSlot = curBase + toId;
                pType[tSlot] = 2;
                pFrom[tSlot] = rc;
                pPatOrXf[tSlot] = xi;
                pDep[tSlot] = baseArr;
                pPrevRound[tSlot] = k;
                pEvCnt[tSlot] = evCnt;
                pDur[tSlot] = xferDur;
                pUnconf[tSlot] = inUnconfEv;
                if (!inNextMarked[toId]) {
                  inNextMarked[toId] = 1;
                  nextMarked[nextMarkedLen++] = toId;
                }
              }
            }
          }
        }

        reachedRound = k;
        for (var nm = 0; nm < nextMarkedLen; nm++) {
          var stM = nextMarked[nm];
          marked[nm] = stM;
          inNextMarked[stM] = 0;
        }
        markedLen = nextMarkedLen;
        if (!markedLen) break;
      }

      /* 目的駅（配列対応）に最速で到達したラウンドを探す。
         まず「乗車(ride)で到着した候補」を優先し、末尾に徒歩乗換だけが付く矛盾を防ぐ。 */
      var bestRound = -1;
      var bestTargetId = -1;
      var bestTime = INF;

      function checkTargets(requireRideEnd) {
        for (var rk = 1; rk <= reachedRound; rk++) {
          var rArr = roundArr[rk];
          var rBase = rk * N;
          for (var ti = 0; ti < targetIds.length; ti++) {
            var tcId = targetIds[ti];
            var aT = rArr[tcId];
            if (aT >= INF) continue;
            if (requireRideEnd && pType[rBase + tcId] !== 1) continue;
            if (aT < bestTime) {
              bestTime = aT;
              bestRound = rk;
              bestTargetId = tcId;
            }
          }
        }
      }
      checkTargets(true);
      if (bestRound < 0) checkTargets(false);
      if (bestRound < 0) return null;

      var bestTarget = idToCode[bestTargetId];
      var legs = [];
      var curId = bestTargetId;
      var curK = bestRound;
      var guard = 0;
      while (curId !== fromId && guard++ < 15) {
        if (curK <= 0 || roundArr[curK][curId] >= INF) break;
        var sl = curK * N + curId;
        var ty = pType[sl];
        var frId = pFrom[sl];
        if (ty === 1) {
          var rp = fastPats[pPatOrXf[sl]];
          var bPos = pBoardPos[sl];
          var aPos = pAlightPos[sl];
          legs.push({
            type: 'ride',
            from: idToCode[frId],
            to: idToCode[curId],
            line: rp.line,
            headsign: rp.headsign,
            dep: pDep[sl],
            arr: roundArr[curK][curId],
            stopsCount: aPos - bPos,
            dirSign: calcRideDirSign(rp.line, rp.rawStops, bPos, aPos),
            prevRoundIdx: pPrevRound[sl],
            extraXferMin: pExtraMin[sl],
            extraXferEv: pExtraEv[sl],
            unconfirmedXferEv: !!pUnconf[sl]
          });
        } else if (ty === 2) {
          var xfObj = xferById[frId][pPatOrXf[sl]];
          legs.push({
            type: 'transfer',
            from: xfObj.from,
            to: xfObj.to,
            dep: pDep[sl],
            arr: roundArr[curK][curId],
            dur: pDur[sl],
            baseMin: xfObj.baseMin,
            distM: xfObj.distM,
            ground: xfObj.groundBool,
            groundStatus: xfObj.groundStatus,
            outsideGate: xfObj.outsideGate,
            needsStaff: xfObj.needsStaff,
            stepFreeUnconfirmed: xfObj.stepFreeUnconfirmed,
            evOnlyUnconfirmed: !!pUnconf[sl],
            evCount: pEvCnt[sl],
            sameName: xfObj.sameName,
            note: xfObj.note,
            prevRoundIdx: pPrevRound[sl]
          });
        } else {
          break;
        }
        curId = frId;
        curK = pPrevRound[sl];
      }
      legs.reverse();

      /* 万一末尾が transfer レグになった場合（単一コード指定で別路線駅に着いた場合など）は、
         同じ駅名の連絡なら最終降車駅をその手前にして余計な乗換を省く */
      if (legs.length >= 2 && legs[legs.length - 1].type === 'transfer' && legs[legs.length - 1].sameName) {
        legs.pop();
        bestTarget = legs[legs.length - 1].to;
        bestTime = legs[legs.length - 1].arr;
      }

      /* 同一駅内乗換（例: E-28 都庁前）補完 ＆ 方面別乗換ガイド・通過駅数・出発方面追加EVの反映 */
      var fullLegs = [];
      for (var li = 0; li < legs.length; li++) {
        var lg = legs[li];
        if (lg.type === 'ride') {
          var skipped = 0;
          if (lg.line !== 'E') {
            var numSpan = Math.abs(stopCodeNum(lg.to) - stopCodeNum(lg.from));
            if (numSpan > lg.stopsCount) skipped = numSpan - lg.stopsCount;
          }
          lg.skippedStops = skipped;
        }
        if (li > 0 && legs[li - 1].type === 'ride' && lg.type === 'ride' && legs[li - 1].to === lg.from) {
          var sameId = index.codeToId[lg.from];
          fullLegs.push({
            type: 'transfer',
            from: lg.from,
            to: lg.from,
            dep: legs[li - 1].arr,
            arr: lg.dep,
            dur: lg.dep - legs[li - 1].arr,
            baseMin: 2,
            distM: 0,
            ground: false,
            groundStatus: 'no',
            outsideGate: 'no',
            needsStaff: false,
            evCount: 0,
            sameStation: true,
            noPlatformEvWarning: sameId != null ? !!noPfEvById[sameId] : false,
            note: '同じ駅の中での乗り換え（ホーム移動）'
          });
        }
        fullLegs.push(lg);
      }

      for (var fi = 0; fi < fullLegs.length; fi++) {
        var fl = fullLegs[fi];
        if (fl.type === 'transfer' && !fl.sameStation) {
          var prevR = (fi > 0 && fullLegs[fi - 1].type === 'ride') ? fullLegs[fi - 1] : null;
          var nextR = (fi + 1 < fullLegs.length && fullLegs[fi + 1].type === 'ride') ? fullLegs[fi + 1] : null;
          if (nextR && nextR.extraXferMin) {
            fl.dur += nextR.extraXferMin;
            fl.arr += nextR.extraXferMin;
            fl.evCount += (nextR.extraXferEv || 0);
          }
          if (nextR && nextR.unconfirmedXferEv) {
            fl.evOnlyUnconfirmed = true;
          }
          var xDef = xferByPair[fl.from + '|' + fl.to];
          var guide = resolveTransferRouteGuide(xDef, fl.from, fl.to, prevR, nextR);
          if (guide) {
            fl.evCount = guide.evCount != null ? guide.evCount : fl.evCount;
            fl.ground = guide.ground === 'yes';
            fl.groundStatus = guide.ground || fl.groundStatus;
            fl.outsideGate = guide.outsideGate || fl.outsideGate;
            fl.needsStaff = !!guide.needsStaff;
            fl.evOnlyUnconfirmed = !!guide.evOnlyUnconfirmed;
            fl.stepFreeUnconfirmed = !!guide.stepFreeUnconfirmed;
            fl.viaOtherPlatform = !!guide.viaOtherPlatform;
            fl.guide = guide;
          }
        }
      }

      var rideMin = 0;
      var xferMin = 0;
      var rideCount = 0;
      for (var fli = 0; fli < fullLegs.length; fli++) {
        var l = fullLegs[fli];
        if (l.type === 'ride') {
          rideMin += (l.arr - l.dep);
          rideCount++;
        } else if (l.type === 'transfer') {
          xferMin += (l.arr - l.dep);
        }
      }
      var firstDep = fullLegs.length ? fullLegs[0].dep : depMin;
      var totalMin = bestTime - depMin;
      var waitMin = Math.max(0, totalMin - rideMin - xferMin);

      return {
        from: fromCode,
        to: bestTarget,
        depMin: depMin,
        firstTrainDep: firstDep,
        arrMin: bestTime,
        totalMin: totalMin,
        rideMin: rideMin,
        waitMin: waitMin,
        xferMin: xferMin,
        transfers: Math.max(0, rideCount - 1),
        legs: fullLegs
      };
    }

    var result = null;
    if (avoidUnconfirmed) {
      result = runSearch(true);
    }
    if (!result) {
      result = runSearch(false);
    }
    for (var tc = 0; tc < touchedTgtLen; tc++) {
      patMaxTgt[touchedTgtPats[tc]] = -1;
    }
    return result;
  }

  /* 30分幅（startMin から 5分おき7通り）で探索し、中央値・最短・最長を返す */
  function evaluateSubwayWindow(index, svc, fromCode, toCodeOrList, startHourOrMin, evXferExtra, isMinutes) {
    var samples = [];
    var baseMin = isMinutes ? Math.max(5 * 60, Math.min(22 * 60 + 30, Math.round(startHourOrMin))) : (startHourOrMin * 60);
    for (var off = 0; off <= 30; off += 5) {
      var res = planSubwayTrip(index, svc, fromCode, toCodeOrList, baseMin + off, evXferExtra);
      if (res) samples.push(res);
    }
    if (!samples.length) return null;
    samples.sort(function (a, b) { return a.totalMin - b.totalMin; });
    var med = samples[Math.floor(samples.length / 2)];
    return {
      baseMin: baseMin,
      medianMin: med.totalMin,
      minMin: samples[0].totalMin,
      maxMin: samples[samples.length - 1].totalMin,
      sampleCount: samples.length,
      representative: med
    };
  }

  /* 指定の地下鉄到着締切 arrDeadlineMin 以下で到着する、最も遅い実際のGTFS便を探す。
     出発駅の実際の発車時刻列（departMinsById）上で二分探索し、毎分スキャンと同一の最遅便をO(log K)回で特定する。 */
  function findLatestTripArrivingBy(index, svc, fromCode, toCodeOrList, arrDeadlineMin, evXferExtra) {
    if (!fromCode || !toCodeOrList) return null;
    var startScan = Math.max(5 * 60, Math.floor(arrDeadlineMin - 105));
    var endScan = Math.min(23 * 60 + 45, Math.ceil(arrDeadlineMin));
    if (startScan > endScan) return null;

    var targets = Array.isArray(toCodeOrList) ? toCodeOrList : [toCodeOrList];
    if (targets.indexOf(fromCode) >= 0) {
      var sameT = Math.min(endScan, Math.floor(arrDeadlineMin));
      if (sameT < startScan) return null;
      return planSubwayTrip(index, svc, fromCode, toCodeOrList, sameT, evXferExtra);
    }

    var svcData = index.bySvc[svc];
    var fromId = index.codeToId && index.codeToId[fromCode];
    if (!svcData || fromId == null) return null;

    var departMins = svcData.departMinsById[fromId];
    var candT = [startScan];
    if (departMins && departMins.length) {
      var dIdx = lowerBound(departMins, startScan);
      for (var i = dIdx, len = departMins.length; i < len; i++) {
        var nextT = departMins[i] + 1;
        if (nextT > endScan) break;
        if (nextT > candT[candT.length - 1]) candT.push(nextT);
      }
    }

    var lo = 0;
    var hi = candT.length - 1;
    var best = null;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var tr = planSubwayTrip(index, svc, fromCode, toCodeOrList, candT[mid], evXferExtra);
      if (tr && tr.arrMin <= arrDeadlineMin) {
        best = tr;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  /* 徒歩分（通常80m/分基準）を渋谷駅前観測値（1.03m/s, σ=0.23）でベビーカー換算 */
  function convertWalkMin(officialWalkMin) {
    if (officialWalkMin == null || officialWalkMin < 0) return null;
    if (officialWalkMin === 0) return { adult: 0, strollerAvg: 0, strollerSlow: 0 };
    var distEstM = officialWalkMin * 80;
    return {
      adult: officialWalkMin,
      strollerAvg: Math.max(officialWalkMin, Math.ceil((distEstM / SPEED.STROLLER_MPS) / 60)),
      strollerSlow: Math.max(officialWalkMin, Math.ceil((distEstM / SPEED.STROLLER_SLOW_MPS) / 60)),
      distEstM: distEstM
    };
  }

  /* 距離(m)から直接、大人(1.35m/s)・ベビーカー平均(1.03m/s)・ベビーカー遅め(0.80m/s)の徒歩分を算出 */
  function walkMinFromMeters(meters) {
    if (meters == null || meters < 0) return null;
    return {
      meters: Math.round(meters),
      adult: Math.max(1, Math.ceil((meters / SPEED.ADULT_MODEL_MPS) / 60)),
      strollerAvg: Math.max(1, Math.ceil((meters / SPEED.STROLLER_MPS) / 60)),
      strollerSlow: Math.max(1, Math.ceil((meters / SPEED.STROLLER_SLOW_MPS) / 60))
    };
  }

  /* エレベーター回数から駅構内縦移動時間（短め・設定どおり・余裕め）を算出（実測データ無しの仮定値、二重計上なし） */
  function calcStationEvTimes(evCount, evWaitPerUse) {
    if (!evCount) return { min: 0, mid: 0, max: 0 };
    var perMin = Math.max(1.5, evWaitPerUse - 2);
    var perMid = evWaitPerUse;
    var perMax = Math.max(evWaitPerUse + 2, Math.round(evWaitPerUse * 1.4));
    return {
      min: Math.round(evCount * perMin),
      mid: Math.round(evCount * perMid),
      max: Math.round(evCount * perMax)
    };
  }

  /* 赤ちゃん・ふらっと施設が、通過時刻 passMin（分）・曜日区分 dayTypeOrSvc（'wd'|'sat'|'sun'|'we'）で営業中か判定 */
  function checkFlatOpenAt(flat, dayTypeOrSvc, passMin) {
    if (!flat) return { state: 'unknown', label: '利用時間は公式確認' };
    /* 曜日チェック（平日・土曜・日曜を正確に区別） */
    if (dayTypeOrSvc === 'wd' && flat.openWd === false) {
      return { state: 'closed', label: '平日は利用対象外' };
    }
    if (dayTypeOrSvc === 'sat' && flat.openSat === false) {
      return { state: 'closed', label: '土曜は利用対象外' };
    }
    if (dayTypeOrSvc === 'sun' && flat.openSun === false) {
      return { state: 'closed', label: '日曜・祝日は利用対象外' };
    }
    if (dayTypeOrSvc === 'we' && flat.openSat === false && flat.openSun === false) {
      return { state: 'closed', label: '土日は利用対象外（平日のみ）' };
    }
    var satOnlyNote = (dayTypeOrSvc === 'we' && flat.openSat === true && flat.openSun === false) ? '（土曜可・日曜休）' : '';

    if (flat.openMin != null && flat.closeMin != null && passMin != null) {
      var pStr = formatMin(passMin);
      if (passMin < flat.openMin) {
        return { state: 'closed', label: pStr + '頃は営業時間前（' + formatMin(flat.openMin) + '〜）' };
      }
      if (passMin >= flat.closeMin) {
        return { state: 'closed', label: pStr + '頃は営業時間終了後（〜' + formatMin(flat.closeMin) + '）' };
      }
      return { state: 'open', label: pStr + '頃に利用可' + satOnlyNote };
    }
    return { state: 'unknown', label: '利用時間は下の記載を確認' + satOnlyNote };
  }

  /* ---------- 総合ベビーカー移動診断（出発駅 <-> 目的地または到着駅） ---------- */
  function estimateStrollerJourney(appData, ttIndex, opts) {
    var fromCode = opts.fromCode;
    var dest = opts.dest || null;
    var targetStationCode = opts.toCode || null;
    var selectedDate = opts.selectedDate || '';
    var trainCal = appData && appData.meta && appData.meta.trainCalendar;
    var busCal = appData && appData.meta && appData.meta.busCalendar;
    var schedInfo = resolveScheduleForDate(selectedDate, opts.dayType || opts.svc || 'sun', trainCal, busCal);
    var svc = schedInfo.trainSvc;
    var evWaitPerUse = opts.evWaitPerUse != null ? opts.evWaitPerUse : 5; /* 既定5分/回（実測なしのため遅刻しにくい大きめの初期仮定・調整可） */
    var isReturn = !!opts.isReturn;
    /* timeMode: 'arrive'（着きたい時刻から逆算） | 'depart'（出発する時刻から調べる） */
    var timeMode = opts.timeMode || (isReturn ? 'depart' : (opts.targetTimeMin != null ? 'arrive' : 'depart'));
    var targetTimeMin = opts.targetTimeMin != null ? opts.targetTimeMin : ((opts.hour != null ? opts.hour : 10) * 60);

    var stations = appData.stations;
    if (!stations[fromCode]) return null;

    var candidateStations = dest ? dest.stations.slice() : [targetStationCode];
    candidateStations = candidateStations.filter(function (c) { return !!stations[c]; });
    if (!candidateStations.length) return null;

    var busByStation = {};
    if (dest && dest.toeiBus && dest.toeiBus.length) {
      dest.toeiBus.forEach(function (b) {
        busByStation[b.station] = b;
      });
    }

    /* 乗換時の探索設定：各乗換駅の調査済みEV回数×evWaitPerUseを正確に反映し、EVのみ未確認乗換を優先回避 */
    var strollerSearchOpt = { evWaitPerUse: evWaitPerUse, avoidUnconfirmedEv: true };
    var adultSearchOpt = { evWaitPerUse: 0, avoidUnconfirmedEv: false };

    /* 帰りの自宅最寄り駅は、同じ駅名の都営他路線（例: 新宿 S-01 と E-27）でも地上に出られるため候補に含める */
    var homeTargetCodes = isReturn ? getSameNameStationCodes(appData, fromCode) : null;

    function buildLastMile(stCode, refHour) {
      if (!dest) {
        return { mode: 'station_only', adult: 0, strollerAvg: 0, strollerTyp: 0, strollerSlow: 0, label: '到着駅まで' };
      }
      var busInfo = busByStation[stCode];
      if (busInfo) {
        var busRes = resolveBusLinkSchedule(busInfo, isReturn ? 'ret' : 'out', {
          selectedDate: selectedDate,
          dayType: schedInfo.busDayType,
          busCal: busCal
        });
        if (!busRes || !busRes.available || !busRes.data) {
          var missRoutes = (busRes && busRes.missingRoutes && busRes.missingRoutes.length) ? busRes.missingRoutes : (busInfo.routes || []);
          return {
            mode: 'toei_bus_missing',
            label: isReturn ? (busInfo.retLabel || busInfo.label) : busInfo.label,
            busScheduleLabel: (busRes && busRes.scheduleLabel) || '元GTFSデータに便が未収録',
            missingRoutes: missRoutes,
            fromStop: isReturn ? busInfo.toStop : busInfo.fromStop,
            toStop: isReturn ? busInfo.fromStop : busInfo.toStop,
            adult: 0,
            strollerAvg: 0,
            strollerTyp: 0,
            strollerSlow: 0
          };
        }
        var svcObj = busRes.data;
        var hKey = String(Math.max(7, Math.min(21, refHour)));
        var hObj = svcObj && svcObj.byHour && svcObj.byHour[hKey];
        var busRide = (hObj && hObj.med != null) ? hObj.med : (svcObj && svcObj.med != null ? svcObj.med : 15);
        var tripsPerH = (hObj && hObj.n) ? hObj.n : (svcObj && svcObj.dayTrips ? Math.max(1, Math.round(svcObj.dayTrips / 9)) : 3);
        var busWaitAdult = Math.max(2, Math.round(30 / Math.max(1, tripsPerH)));
        var busWaitSlow = Math.min(20, busWaitAdult + Math.min(12, Math.round(60 / Math.max(1, tripsPerH))));
        var walkAfter = convertWalkMin(busInfo.walkAfterMin || 0);
        var stAvg = busRide + busWaitAdult + 2 + (walkAfter ? walkAfter.strollerAvg : 0);
        var stSlow = busRide + busWaitSlow + 3 + (walkAfter ? walkAfter.strollerSlow : 0);
        /* 到着時刻逆算時にバス最短待ちギリギリで遅刻しないよう、通常と混雑時の中間値を基準にする */
        var stTyp = Math.round((stAvg + stSlow) / 2);
        return {
          mode: 'toei_bus',
          label: isReturn ? (busInfo.retLabel || busInfo.label) : busInfo.label,
          busProfileKey: busRes.profileKey,
          busScheduleLabel: busRes.scheduleLabel,
          busIsSpecial: !!busRes.isSpecial,
          busHolidayFallback: !!busRes.isHolidayFallback,
          busPartialMissing: busRes.partialMissingRoutes || null,
          fromStop: isReturn ? busInfo.toStop : busInfo.fromStop,
          toStop: isReturn ? busInfo.fromStop : busInfo.toStop,
          busRideMin: busRide,
          tripsPerHour: tripsPerH,
          busWaitAvg: busWaitAdult,
          busWaitSlow: busWaitSlow,
          walkAfterMin: busInfo.walkAfterMin || 0,
          walkAfterUnknown: !busInfo.walkAfterMin,
          adult: busRide + busWaitAdult + (walkAfter ? walkAfter.adult : 0),
          strollerAvg: stAvg,
          strollerTyp: stTyp,
          strollerSlow: stSlow
        };
      }
      if (dest.needsOtherTransit) {
        return {
          mode: 'other_transit',
          label: 'ここから他社線に乗り換え（他社時刻表は未収録のため、都営駅までを計算）',
          routeText: dest.routeText,
          adult: 0,
          strollerAvg: 0,
          strollerTyp: 0,
          strollerSlow: 0
        };
      }
      if (dest.walkMin != null) {
        var wk = convertWalkMin(dest.walkMin);
        return {
          mode: 'walk',
          label: dest.walkAdjacent ? '駅に隣接または直結（参考1分）' : ('駅から徒歩' + dest.walkMin + '分（公式案内）'),
          officialWalkMin: dest.walkMin,
          walkAdjacent: !!dest.walkAdjacent,
          adult: wk.adult,
          strollerAvg: wk.strollerAvg,
          strollerTyp: wk.strollerAvg,
          strollerSlow: wk.strollerSlow,
          distEstM: wk.distEstM
        };
      }
      return {
        mode: 'walk_unknown',
        label: '駅からの徒歩分数は公式案内で確認できないため、最寄り都営駅までを計算しています',
        routeText: dest.routeText,
        adult: 0,
        strollerAvg: 0,
        strollerTyp: 0,
        strollerSlow: 0
      };
    }

    var bestEval = null;
    var alternatives = [];
    var evPerMin = Math.max(1.5, evWaitPerUse - 2);
    var evPerMax = Math.max(evWaitPerUse + 2, Math.round(evWaitPerUse * 1.4));

    /* 1本の具体的な実便から通過駅リスト・通過時刻・乗換イベント・駅注意点を抽出するヘルパー */
    function buildTripMeta(trip, origEvMid, isRet) {
      var xferEvents = [];
      var xferEvCount = 0;
      trip.legs.forEach(function (lg) {
        if (lg.type === 'transfer') {
          var extraCnt = lg.sameStation ? 0 : (lg.evCount != null ? lg.evCount : 2);
          xferEvCount += extraCnt;
          xferEvents.push({
            from: lg.from,
            to: lg.to,
            fromName: stations[lg.from] ? stations[lg.from].name : lg.from,
            toName: stations[lg.to] ? stations[lg.to].name : lg.to,
            note: lg.note,
            ground: !!lg.ground,
            groundStatus: lg.groundStatus || (lg.ground ? 'yes' : 'no'),
            outsideGate: lg.outsideGate || 'unknown',
            needsStaff: !!lg.needsStaff,
            evOnlyUnconfirmed: !!lg.evOnlyUnconfirmed,
            stepFreeUnconfirmed: !!lg.stepFreeUnconfirmed,
            viaOtherPlatform: !!lg.viaOtherPlatform,
            sameStation: !!lg.sameStation,
            distM: lg.distM || 0,
            dur: lg.dur,
            baseMin: lg.baseMin || 2,
            evCount: extraCnt,
            guide: lg.guide || null
          });
        }
      });

      var routeStations = [trip.from];
      var stationPassMin = {};
      var firstRideDep = trip.legs.length ? trip.legs[0].dep : targetTimeMin;
      stationPassMin[trip.from] = Math.max(0, firstRideDep - origEvMid);

      trip.legs.forEach(function (lg) {
        if (lg.type === 'ride') {
          if (routeStations.indexOf(lg.to) < 0) routeStations.push(lg.to);
          stationPassMin[lg.to] = lg.arr;
        } else if (lg.type === 'transfer') {
          if (routeStations.indexOf(lg.from) < 0) routeStations.push(lg.from);
          if (routeStations.indexOf(lg.to) < 0) routeStations.push(lg.to);
          stationPassMin[lg.from] = lg.dep;
          stationPassMin[lg.to] = lg.arr;
        }
      });
      if (routeStations.indexOf(trip.to) < 0) routeStations.push(trip.to);
      if (stationPassMin[trip.to] == null) stationPassMin[trip.to] = trip.arrMin;

      var stationWarnings = [];
      routeStations.forEach(function (sc) {
        var s = stations[sc];
        if (s && s.bf && s.bf.warnings && s.bf.warnings.length) {
          s.bf.warnings.forEach(function (w) {
            stationWarnings.push({ code: sc, name: s.name, line: s.line, text: w });
          });
        }
      });
      xferEvents.forEach(function (x) {
        if (x.evOnlyUnconfirmed) {
          stationWarnings.push({ code: x.from, name: x.fromName, line: x.from[0], text: '東日本橋〜馬喰横山（浅草線 西馬込方面）はエレベーターだけの乗換経路が確認できません（階段昇降機の案内あり・乗車駅で係員に申告）' });
        } else if (x.ground) {
          stationWarnings.push({ code: x.from, name: x.fromName, line: x.from[0], text: x.note + '（地上移動・エレベーター計' + x.evCount + '回／雨天・信号待ちに注意）' });
        } else if (x.stepFreeUnconfirmed) {
          stationWarnings.push({ code: x.from, name: x.fromName, line: x.from[0], text: x.note + '（地下通路途中に段差が無いか未確認・改札外移動）' });
        } else if (x.needsStaff) {
          stationWarnings.push({ code: x.from, name: x.fromName, line: x.from[0], text: x.note + '（改札を出る前に駅員へ乗り換えを申告・エレベーター計' + x.evCount + '回）' });
        } else if (x.viaOtherPlatform) {
          stationWarnings.push({ code: x.from, name: x.fromName, line: x.from[0], text: x.note + '（反対方面ホーム経由）' });
        }
      });
      return {
        xferEvents: xferEvents,
        xferEvCount: xferEvCount,
        routeStations: routeStations,
        stationPassMin: stationPassMin,
        stationWarnings: stationWarnings
      };
    }

    candidateStations.forEach(function (stCode) {
      var legFrom = isReturn ? stCode : fromCode;
      var legToSpec = isReturn ? homeTargetCodes : stCode;

      var stOrigin = stations[legFrom];
      var originEv = stOrigin.bf ? stOrigin.bf.evCount : 2;
      var originEvTimes = calcStationEvTimes(originEv, evWaitPerUse);

      var approxHour = Math.max(7, Math.min(21, Math.floor(targetTimeMin / 60)));
      var initLm = buildLastMile(stCode, approxHour);

      var evalBaseMin;
      if (timeMode === 'arrive') {
        var roughDestEv = (stations[isReturn ? fromCode : stCode].bf || { evCount: 2 }).evCount;
        var roughTail = isReturn
          ? calcStationEvTimes(roughDestEv, evWaitPerUse).mid
          : (calcStationEvTimes(roughDestEv, evWaitPerUse).mid + initLm.strollerTyp);
        var probeMin = Math.max(6 * 60, targetTimeMin - roughTail - 35);
        var probeTrip = planSubwayTrip(ttIndex, svc, legFrom, legToSpec, probeMin, strollerSearchOpt);
        var estSub = probeTrip ? probeTrip.totalMin : 25;
        var estTrainDep = targetTimeMin - roughTail - estSub;
        evalBaseMin = Math.max(6 * 60, Math.min(22 * 60, estTrainDep - 15));
      } else {
        var preOffset = isReturn ? (initLm.strollerTyp + originEvTimes.mid) : originEvTimes.mid;
        evalBaseMin = Math.max(6 * 60, Math.min(22 * 60, targetTimeMin + preOffset - 10));
      }

      var busBoardApproxMin;
      if (isReturn) {
        busBoardApproxMin = (timeMode === 'depart') ? targetTimeMin : Math.max(7 * 60, evalBaseMin - initLm.strollerTyp);
      } else {
        busBoardApproxMin = (timeMode === 'arrive') ? (targetTimeMin - initLm.strollerTyp) : (evalBaseMin + 30);
      }
      var actualBusHour = Math.max(7, Math.min(21, Math.floor(busBoardApproxMin / 60)));
      var lastMile = buildLastMile(stCode, actualBusHour);

      var adultWin = evaluateSubwayWindow(ttIndex, svc, legFrom, legToSpec, evalBaseMin, adultSearchOpt, true);
      var strollerWin = evaluateSubwayWindow(ttIndex, svc, legFrom, legToSpec, evalBaseMin, strollerSearchOpt, true);
      if (!adultWin || !strollerWin) return;

      var actualToCode = strollerWin.representative.to;
      var stDest = stations[actualToCode];
      var destEv = stDest.bf ? stDest.bf.evCount : 2;
      var sameStationOnly = (legFrom === actualToCode);

      var destEvTimes = sameStationOnly ? { min: 0, mid: 0, max: 0 } : calcStationEvTimes(destEv, evWaitPerUse);
      var origEvTimesEff = sameStationOnly ? { min: 0, mid: 0, max: 0 } : originEvTimes;

      var strollerStationMin = origEvTimesEff.min + destEvTimes.min;
      var strollerStationMid = origEvTimesEff.mid + destEvTimes.mid;
      var strollerStationMax = origEvTimesEff.max + destEvTimes.max;
      var adultStationMin = sameStationOnly ? 0 : 4;

      /* 具体的な推奨便をGTFS実時刻表から決定！ */
      var concreteMidTrip = null;
      var concreteSafeTrip = null;
      var concreteSlowTrip = null;
      var concreteAdultTrip = null;
      var strollerSafeSearchOpt = { evWaitPerUse: evPerMax, avoidUnconfirmedEv: true };

      if (timeMode === 'arrive') {
        var postAdult = (sameStationOnly ? 0 : 2) + (isReturn ? 0 : lastMile.adult);
        var postMid = destEvTimes.mid + (isReturn ? 0 : lastMile.strollerTyp);
        var postMax = destEvTimes.max + (isReturn ? 0 : lastMile.strollerSlow);

        concreteMidTrip = findLatestTripArrivingBy(ttIndex, svc, legFrom, legToSpec, targetTimeMin - postMid, strollerSearchOpt) || strollerWin.representative;
        concreteSafeTrip = findLatestTripArrivingBy(ttIndex, svc, legFrom, legToSpec, targetTimeMin - postMax, strollerSafeSearchOpt) || concreteMidTrip;
        concreteAdultTrip = findLatestTripArrivingBy(ttIndex, svc, legFrom, legToSpec, targetTimeMin - postAdult, adultSearchOpt) || adultWin.representative;
      } else {
        var readyMid = targetTimeMin + (isReturn ? (lastMile.strollerTyp + origEvTimesEff.mid) : origEvTimesEff.mid);
        var readySlow = targetTimeMin + (isReturn ? (lastMile.strollerSlow + origEvTimesEff.max) : origEvTimesEff.max);
        var readyAdult = targetTimeMin + (isReturn ? (lastMile.adult + 2) : 2);
        concreteMidTrip = planSubwayTrip(ttIndex, svc, legFrom, legToSpec, Math.round(readyMid), strollerSearchOpt) || strollerWin.representative;
        concreteSlowTrip = planSubwayTrip(ttIndex, svc, legFrom, legToSpec, Math.round(readySlow), strollerSafeSearchOpt) || concreteMidTrip;
        concreteSafeTrip = concreteMidTrip;
        concreteAdultTrip = planSubwayTrip(ttIndex, svc, legFrom, legToSpec, Math.round(readyAdult), adultSearchOpt) || adultWin.representative;
      }

      var repS = concreteMidTrip;
      var repA = concreteAdultTrip;
      actualToCode = repS.to;
      stDest = stations[actualToCode];
      destEv = stDest.bf ? stDest.bf.evCount : 2;
      sameStationOnly = (legFrom === actualToCode);
      destEvTimes = sameStationOnly ? { min: 0, mid: 0, max: 0 } : calcStationEvTimes(destEv, evWaitPerUse);
      origEvTimesEff = sameStationOnly ? { min: 0, mid: 0, max: 0 } : originEvTimes;
      strollerStationMin = origEvTimesEff.min + destEvTimes.min;
      strollerStationMid = origEvTimesEff.mid + destEvTimes.mid;
      strollerStationMax = origEvTimesEff.max + destEvTimes.max;
      adultStationMin = sameStationOnly ? 0 : 4;

      var midMeta = buildTripMeta(repS, origEvTimesEff.mid, isReturn);
      var safeMeta = buildTripMeta(concreteSafeTrip, origEvTimesEff.max, isReturn);
      var evUsesEntryExit = sameStationOnly ? 0 : (originEv + destEv);
      var busXferCount = lastMile.mode === 'toei_bus' ? 1 : 0;

      /* 帰り道で同駅名の別路線に着いた場合の親切メッセージ */
      var sameNameExitNote = '';
      if (isReturn && actualToCode !== fromCode && stations[actualToCode] && stations[fromCode] && stations[actualToCode].name === stations[fromCode].name) {
        var lineNames = { A: '浅草線', I: '三田線', S: '新宿線', E: '大江戸線' };
        sameNameExitNote = lineNames[actualToCode[0]] + 'の' + stations[actualToCode].name + '駅からそのまま地上へ出られます（' + lineNames[fromCode[0]] + 'への乗り換え不要）';
      }

      /* 大人最短とベビーカー経路が異なる場合の正確な理由判定（乗換が少ないからとは限らないため実態どおりに判定） */
      var avoidedUnconfirmedNote = '';
      var adultUsedUnconf = repA && repA.legs && repA.legs.some(function (l) { return l.type === 'transfer' && l.evOnlyUnconfirmed; });
      var strollerUsedUnconf = repS && repS.legs && repS.legs.some(function (l) { return l.type === 'transfer' && l.evOnlyUnconfirmed; });
      var adultUsedNoPfEv = repA && repA.legs && repA.legs.some(function (l) { return l.type === 'transfer' && l.noPlatformEvWarning; });
      var strollerUsedNoPfEv = repS && repS.legs && repS.legs.some(function (l) { return l.type === 'transfer' && l.noPlatformEvWarning; });

      function routeSig(tr) {
        if (!tr || !tr.legs) return '';
        return tr.legs.filter(function (l) { return l.type === 'transfer'; }).map(function (l) { return l.from + '>' + l.to; }).join(',');
      }
      var sameRouteShape = (routeSig(repA) === routeSig(repS)) && (repA.to === repS.to);
      var routeDiffReason = 'same';
      if (adultUsedUnconf && !strollerUsedUnconf) {
        routeDiffReason = 'avoided_unconfirmed_ev';
        avoidedUnconfirmedNote = '大人1人の最短経路は「東日本橋〜馬喰横山（浅草線 西馬込方面）」を通りますが、この方面はエレベーターだけの経路が確認できない（階段昇降機の案内あり・ベビーカーでは原則そのまま乗れないため要確認）ため、ベビーカーではエレベーター乗換が確認できている別ルートを自動選択しています。';
      } else if (adultUsedNoPfEv && !strollerUsedNoPfEv) {
        routeDiffReason = 'avoided_no_platform_ev';
        avoidedUnconfirmedNote = '大人1人の最短経路にはホームへのエレベーターが無い駅での乗り換えが含まれるため、ベビーカーではエレベーターで移動できる直通便または別ルートを自動選択しています。';
      } else if (!sameRouteShape) {
        if (repS.transfers < repA.transfers) {
          routeDiffReason = 'fewer_transfers';
        } else {
          routeDiffReason = 'stroller_ev_optimized';
        }
      }

      /* 選んだ具体便から、すべての時刻・所要時間・内訳を1分単位で完全一致させる！ */
      var adultTotal, strollerMinTotal, strollerMidTotal, strollerMaxTotal;
      var subwayMidMin, subwayMinMin, subwayMaxMin, adultSubwayActual;
      var scheduleSummary;

      if (timeMode === 'arrive') {
        var preBeforeTrainSafe = origEvTimesEff.max + (isReturn ? lastMile.strollerSlow : 0);
        var preBeforeTrainMid = origEvTimesEff.mid + (isReturn ? lastMile.strollerTyp : 0);
        var preBeforeTrainAdult = (sameStationOnly ? 0 : 2) + (isReturn ? lastMile.adult : 0);
        var postAfterTrainMid = destEvTimes.mid + (isReturn ? 0 : lastMile.strollerTyp);
        var postAfterTrainFast = destEvTimes.min + (isReturn ? 0 : lastMile.strollerAvg);
        var postAfterTrainSlow = destEvTimes.max + (isReturn ? 0 : lastMile.strollerSlow);
        var postAfterTrainAdult = (sameStationOnly ? 0 : 2) + (isReturn ? 0 : lastMile.adult);

        var midStartMin = repS.firstTrainDep - preBeforeTrainMid;
        var midArrMin = repS.arrMin + postAfterTrainMid;
        var midArrFastMin = repS.arrMin + postAfterTrainFast;
        var midArrSlowMin = repS.arrMin + postAfterTrainSlow;

        /* 基本プランの出発時刻（midStartMin）のまま、出発駅・乗換・到着駅のEV待ちが長め（evPerMax）だった場合の実際の実便シミュレーション */
        var midIfSlowTrip = sameStationOnly
          ? repS
          : (planSubwayTrip(ttIndex, svc, legFrom, legToSpec, Math.round(midStartMin + preBeforeTrainSafe), strollerSafeSearchOpt) || repS);
        var midDelayedArrMin = Math.max(midArrSlowMin, midIfSlowTrip.arrMin + postAfterTrainSlow);
        var midDelayedMissedTrain = midIfSlowTrip.firstTrainDep > repS.firstTrainDep || midIfSlowTrip.arrMin > repS.arrMin;

        var safeStartMin = concreteSafeTrip.firstTrainDep - preBeforeTrainSafe;
        var safeArrMidMin = concreteSafeTrip.arrMin + postAfterTrainMid;
        var safeArrSlowMin = concreteSafeTrip.arrMin + postAfterTrainSlow;

        var adultStartMin = repA.firstTrainDep - preBeforeTrainAdult;
        var adultArrMin = repA.arrMin + postAfterTrainAdult;

        subwayMidMin = repS.arrMin - repS.firstTrainDep;
        subwayMinMin = subwayMidMin;
        subwayMaxMin = Math.max(subwayMidMin, concreteSafeTrip.arrMin - concreteSafeTrip.firstTrainDep);
        adultSubwayActual = repA.arrMin - repA.firstTrainDep;

        adultTotal = adultArrMin - adultStartMin;
        strollerMidTotal = midArrMin - midStartMin;
        strollerMinTotal = strollerStationMin + subwayMidMin + lastMile.strollerAvg;
        strollerMaxTotal = strollerStationMax + subwayMaxMin + lastMile.strollerSlow;

        scheduleSummary = {
          mode: 'arrive',
          targetTime: formatMin(targetTimeMin),
          evMinPerUse: evPerMin,
          evMidPerUse: evWaitPerUse,
          evMaxPerUse: evPerMax,
          safeStartMin: safeStartMin,
          midStartMin: midStartMin,
          adultStartMin: adultStartMin,
          safeStartStr: formatMin(safeStartMin),
          midStartStr: formatMin(midStartMin),
          adultStartStr: formatMin(adultStartMin),
          safeTrainDepStr: formatMin(concreteSafeTrip.firstTrainDep),
          safeTrainArrStr: formatMin(concreteSafeTrip.arrMin),
          midTrainDepStr: formatMin(repS.firstTrainDep),
          midTrainArrStr: formatMin(repS.arrMin),
          estArrivalMidMin: midArrMin,
          estArrivalMidStr: formatMin(midArrMin),
          estArrivalFastStr: formatMin(midArrFastMin),
          estArrivalSlowMin: midArrSlowMin,
          estArrivalSlowStr: formatMin(midArrSlowMin),
          midDelayedArrMin: midDelayedArrMin,
          midDelayedArrStr: formatMin(midDelayedArrMin),
          midDelayedMissedTrain: midDelayedMissedTrain,
          midDelayedTotalMin: midDelayedArrMin - midStartMin,
          estArrivalSafeMidStr: formatMin(safeArrMidMin),
          estArrivalSafeStr: formatMin(safeArrSlowMin),
          midMayExceedTarget: midArrSlowMin > targetTimeMin || midDelayedArrMin > targetTimeMin,
          hasDistinctSafeTrain: concreteSafeTrip.firstTrainDep !== repS.firstTrainDep,
          safeTotalMin: safeArrSlowMin - safeStartMin,
          adultArrStr: formatMin(adultArrMin)
        };
      } else {
        /* 出発時刻指定（主に帰り）：電車到着時刻より前に地上に出る矛盾を構造上ゼロにする */
        var arrFastMin = repS.arrMin + destEvTimes.min + (isReturn ? 0 : lastMile.strollerAvg);
        var arrMidMin = repS.arrMin + destEvTimes.mid + (isReturn ? 0 : lastMile.strollerTyp);
        var arrSlowMin = Math.max(
          arrMidMin,
          concreteSlowTrip.arrMin + destEvTimes.max + (isReturn ? 0 : lastMile.strollerSlow)
        );
        var arrAdultMin = repA.arrMin + (sameStationOnly ? 0 : 2) + (isReturn ? 0 : lastMile.adult);

        adultTotal = Math.max(0, arrAdultMin - targetTimeMin);
        strollerMinTotal = Math.max(0, arrFastMin - targetTimeMin);
        strollerMidTotal = Math.max(0, arrMidMin - targetTimeMin);
        strollerMaxTotal = Math.max(strollerMidTotal, arrSlowMin - targetTimeMin);

        /* 内訳②（地下鉄：乗車＋ホームでの電車待ち＋乗換）が ①+②+③=strollerMidTotal と完全一致！ */
        subwayMidMin = Math.max(0, strollerMidTotal - strollerStationMid - lastMile.strollerTyp);
        subwayMinMin = Math.max(0, strollerMinTotal - strollerStationMin - lastMile.strollerAvg);
        subwayMaxMin = Math.max(subwayMidMin, strollerMaxTotal - strollerStationMax - lastMile.strollerSlow);
        adultSubwayActual = Math.max(0, adultTotal - adultStationMin - lastMile.adult);

        scheduleSummary = {
          mode: 'depart',
          departTime: formatMin(targetTimeMin),
          evMinPerUse: evPerMin,
          evMidPerUse: evWaitPerUse,
          evMaxPerUse: evPerMax,
          trainDepStr: formatMin(repS.firstTrainDep),
          trainArrStr: formatMin(repS.arrMin),
          slowTrainDepStr: formatMin(concreteSlowTrip.firstTrainDep),
          slowTrainArrStr: formatMin(concreteSlowTrip.arrMin),
          arrFastMin: arrFastMin,
          arrMidMin: arrMidMin,
          arrSlowMin: arrSlowMin,
          arrFastStr: formatMin(arrFastMin),
          arrMidStr: formatMin(arrMidMin),
          arrSlowStr: formatMin(arrSlowMin),
          arrAdultStr: formatMin(arrAdultMin),
          hasDistinctSafeTrain: false
        };
      }

      /* 大回り・ルート違いがあるとき、大人最短や他のEV完結ルート候補との実便比較データを作成 */
      var routeComparison = null;
      if (!sameRouteShape && !sameStationOnly) {
        function describeTripShort(tr) {
          var xfNames = [];
          var xfEv = 0;
          var hasGround = false;
          var hasOutside = false;
          var hasUnconf = false;
          (tr.legs || []).forEach(function (lg) {
            if (lg.type === 'transfer') {
              var fn = stations[lg.from] ? stations[lg.from].name : lg.from;
              var tn = stations[lg.to] ? stations[lg.to].name : lg.to;
              xfNames.push(fn === tn ? fn : (fn + '〜' + tn));
              xfEv += lg.sameStation ? 0 : (lg.evCount != null ? lg.evCount : 2);
              if (lg.ground) hasGround = true;
              if (lg.outsideGate === 'yes') hasOutside = true;
              if (lg.evOnlyUnconfirmed) hasUnconf = true;
            }
          });
          var viaLabel = xfNames.length ? (xfNames.join(' → ') + ' 経由') : '乗り換えなし（直通）';
          return {
            viaLabel: viaLabel,
            transfers: tr.transfers,
            xferEvCount: xfEv,
            totalEvUses: evUsesEntryExit + xfEv,
            hasGround: hasGround,
            hasOutside: hasOutside,
            hasUnconf: hasUnconf,
            depStr: formatMin(tr.firstTrainDep),
            arrStr: formatMin(tr.arrMin),
            subwayMin: tr.arrMin - tr.firstTrainDep,
            totalStrollerMin: (tr.arrMin - tr.firstTrainDep) + strollerStationMid + lastMile.strollerTyp
          };
        }

        var chosenDesc = describeTripShort(repS);
        var adultDesc = describeTripShort(repA);
        var otherAlts = [];
        var seenSigs = {};
        seenSigs[routeSig(repS)] = true;
        seenSigs[routeSig(repA)] = true;

        var chosenXfLegs = (repS.legs || []).filter(function (l) { return l.type === 'transfer' && !l.sameStation; });
        var baseProbeDep = repS.firstTrainDep;
        /* 選んだルートの各乗換ペアを1つずつ除外して、他のEV完結ルート候補を実便で探す */
        for (var ci = chosenXfLegs.length - 1; ci >= 0 && otherAlts.length < 2; ci--) {
          var excl = {};
          excl[chosenXfLegs[ci].from + '|' + chosenXfLegs[ci].to] = true;
          var altTr = planSubwayTrip(ttIndex, svc, legFrom, legToSpec, baseProbeDep, {
            evWaitPerUse: evWaitPerUse,
            avoidUnconfirmedEv: true,
            excludeXferPairs: excl
          });
          if (altTr && altTr.legs && altTr.legs.length) {
            var aSig = routeSig(altTr);
            if (!seenSigs[aSig]) {
              seenSigs[aSig] = true;
              otherAlts.push(describeTripShort(altTr));
            }
          }
        }
        otherAlts.sort(function (x, y) { return x.totalStrollerMin - y.totalStrollerMin; });

        routeComparison = {
          chosen: chosenDesc,
          adult: Object.assign(adultDesc, { adultTotal: adultTotal }),
          otherEvRoutes: otherAlts
        };
      }

      var item = {
        destStationCode: stCode,
        fromCode: legFrom,
        toCode: actualToCode,
        homeCode: fromCode,
        isReturn: isReturn,
        timeMode: timeMode,
        targetTimeMin: targetTimeMin,
        evalHour: Math.floor((repS.firstTrainDep || evalBaseMin) / 60),
        svc: svc,
        scheduleInfo: schedInfo,
        evWaitPerUse: evWaitPerUse,
        adultTotal: adultTotal,
        strollerMin: strollerMinTotal,
        strollerMid: strollerMidTotal,
        strollerMax: strollerMaxTotal,
        diffMin: Math.max(0, strollerMinTotal - adultTotal),
        diffMid: Math.max(0, strollerMidTotal - adultTotal),
        diffMax: Math.max(0, strollerMaxTotal - adultTotal),
        sameNameExitNote: sameNameExitNote,
        avoidedUnconfirmedNote: avoidedUnconfirmedNote,
        routeDiffReason: routeDiffReason,
        routeComparison: routeComparison,
        schedule: scheduleSummary,
        subwayTransfers: repS.transfers,
        busTransfers: busXferCount,
        totalTransfers: repS.transfers + busXferCount,
        adultTotalTransfers: repA.transfers + busXferCount,
        breakdown: {
          adultStationMin: adultStationMin,
          strollerStationMin: strollerStationMin,
          strollerStationMid: strollerStationMid,
          strollerStationMax: strollerStationMax,
          originEvCount: sameStationOnly ? 0 : originEv,
          destEvCount: sameStationOnly ? 0 : destEv,
          xferEvCount: midMeta.xferEvCount,
          totalEvUses: evUsesEntryExit + midMeta.xferEvCount,
          adultSubwayMin: adultSubwayActual,
          strollerSubwayMin: subwayMidMin,
          strollerSubwayRange: [subwayMinMin, subwayMaxMin],
          subwaySamples: strollerWin.sampleCount,
          lastMile: lastMile
        },
        representative: repS,
        safeTrip: concreteSafeTrip,
        safeMeta: safeMeta,
        adultRep: repA,
        transfers: midMeta.xferEvents,
        routeStations: midMeta.routeStations,
        stationPassMin: midMeta.stationPassMin,
        stationWarnings: midMeta.stationWarnings,
        incompleteTail: lastMile.mode === 'other_transit' || lastMile.mode === 'walk_unknown' || lastMile.mode === 'toei_bus_missing'
      };

      alternatives.push(item);
      /* 最後まで計算できるルート（incompleteTail=false）を未収録の途中計算ルートより必ず優先する */
      if (!bestEval || (!item.incompleteTail && bestEval.incompleteTail) || (item.incompleteTail === bestEval.incompleteTail && item.strollerMid < bestEval.strollerMid)) {
        bestEval = item;
      }
    });

    if (!bestEval) return null;
    bestEval.alternatives = alternatives;
    bestEval.missingBusAlternatives = alternatives
      .filter(function (a) { return a.breakdown.lastMile.mode === 'toei_bus_missing'; })
      .map(function (a) {
        return {
          station: a.destStationCode,
          label: a.breakdown.lastMile.label,
          missingRoutes: a.breakdown.lastMile.missingRoutes,
          busScheduleLabel: a.breakdown.lastMile.busScheduleLabel
        };
      });
    return bestEval;
  }

  /* 後方互換＆テスト用: 目標到着時刻（分）からの逆算アドバイス */
  function computeDepartureAdvice(journey, targetArrivalMin) {
    if (!journey || targetArrivalMin == null) return null;
    if (journey.schedule && journey.schedule.mode === 'arrive' && journey.targetTimeMin === targetArrivalMin) {
      return {
        targetArrival: journey.schedule.targetTime,
        adultDepart: journey.schedule.adultStartStr,
        strollerSafeDepart: journey.schedule.safeStartStr,
        strollerMidDepart: journey.schedule.midStartStr,
        strollerFastDepart: formatMin(targetArrivalMin - journey.strollerMin),
        safeTrainDep: journey.schedule.safeTrainDepStr,
        midTrainDep: journey.schedule.midTrainDepStr
      };
    }
    return {
      targetArrival: formatMin(targetArrivalMin),
      adultDepart: formatMin(targetArrivalMin - journey.adultTotal),
      strollerSafeDepart: formatMin(targetArrivalMin - journey.strollerMax),
      strollerMidDepart: formatMin(targetArrivalMin - journey.strollerMid),
      strollerFastDepart: formatMin(targetArrivalMin - journey.strollerMin)
    };
  }

  /* ---------- 一覧カード用：駅EV・電車・徒歩/都バス込みのベビーカー合計目安を高速算出 ---------- */
  function estimateQuickCardAccess(appData, quickTimes, dest, originCode, dayTypeOrSvc, evWaitPerUse, selectedDate) {
    if (!appData || !dest || !quickTimes) return null;
    var stations = appData.stations;
    var origSt = stations[originCode];
    var origEv = origSt && origSt.bf ? origSt.bf.evCount : 2;
    var evW = evWaitPerUse != null ? evWaitPerUse : 5;
    var busCal = appData.meta && appData.meta.busCalendar;
    var busBySt = {};
    (dest.toeiBus || []).forEach(function (b) { busBySt[b.station] = b; });

    var best = null;
    dest.stations.forEach(function (sc) {
      var qt = quickTimes[sc];
      if (!qt || !stations[sc]) return;
      var sameSt = (sc === originCode);
      var destEv = stations[sc].bf ? stations[sc].bf.evCount : 2;
      var evMin = sameSt ? 0 : ((origEv + destEv) * evW);
      var tailMin = 0;
      var tailKind = 'walk_unknown';
      var busXfer = 0;

      if (busBySt[sc]) {
        var b = busBySt[sc];
        var busRes = resolveBusLinkSchedule(b, 'out', {
          selectedDate: selectedDate || '',
          dayType: dayTypeOrSvc,
          busCal: busCal
        });
        if (!busRes || !busRes.available || !busRes.data) {
          tailMin = 0;
          tailKind = 'toei_bus_missing';
          busXfer = 1;
        } else {
          var sObj = busRes.data;
          var hObj = sObj && sObj.byHour && (sObj.byHour['10'] || sObj.byHour['11']);
          var ride = (hObj && hObj.med != null) ? hObj.med : (sObj && sObj.med != null ? sObj.med : 15);
          var tph = (hObj && hObj.n) ? hObj.n : (sObj && sObj.dayTrips ? Math.max(1, Math.round(sObj.dayTrips / 9)) : 3);
          var waitAvg = Math.max(2, Math.round(30 / Math.max(1, tph)));
          var waitSlow = Math.min(20, waitAvg + Math.min(12, Math.round(60 / Math.max(1, tph))));
          var wa = convertWalkMin(b.walkAfterMin || 0);
          var sAvg = ride + waitAvg + 2 + (wa ? wa.strollerAvg : 0);
          var sSlow = ride + waitSlow + 3 + (wa ? wa.strollerSlow : 0);
          tailMin = Math.round((sAvg + sSlow) / 2);
          tailKind = 'toei_bus';
          busXfer = 1;
        }
      } else if (dest.needsOtherTransit) {
        tailMin = 0;
        tailKind = 'other_transit';
      } else if (dest.walkMin != null) {
        tailMin = convertWalkMin(dest.walkMin).strollerAvg;
        tailKind = 'walk';
      }

      var totalEst = evMin + qt.min + tailMin;
      var incomplete = (tailKind === 'other_transit' || tailKind === 'walk_unknown' || tailKind === 'toei_bus_missing');
      if (!best || (!incomplete && best.incomplete) || (incomplete === best.incomplete && totalEst < best.totalEst)) {
        best = {
          station: sc,
          stationName: stations[sc].name,
          trainMin: qt.min,
          evMin: evMin,
          tailMin: tailMin,
          tailKind: tailKind,
          subwayTransfers: qt.transfers,
          busTransfers: busXfer,
          totalTransfers: qt.transfers + busXfer,
          totalEst: totalEst,
          incomplete: incomplete,
          altStationCount: Math.max(0, dest.stations.length - 1)
        };
      }
    });
    return best;
  }

  /* ---------- 行き先の絞り込み ---------- */
  function filterDestinations(dests, filters) {
    var f = filters || {};
    var q = (f.query || '').trim().toLowerCase();
    var facSvc = f.facilitySvc || (f.selectedDate ? resolveScheduleForDate(f.selectedDate).facilitySvc : ((f.dayType || f.svc) === 'wd' ? 'wd' : 'we'));
    return dests.filter(function (d) {
      if (f.catGroup && f.catGroup !== 'all' && d.catGroup !== f.catGroup) return false;
      if (f.hideClosed && d.badges.longClosed) return false;
      if (f.hideClosedOnDate && f.selectedDate) {
        var cs = checkDestClosedOnDate(d, f.selectedDate);
        if (cs.closed) return false;
      }
      if (f.excludeResidentNg && d.badges.residentRestriction === 'ng') return false;
      if (f.foodCourt && !d.badges.foodCourt) return false;
      if (f.indoorPlay && !d.badges.indoorPlay) return false;
      if (f.infantArea && !d.badges.infantArea) return false;
      if (f.diaper && d.radar.diaper == null) return false;
      if (f.nursing && (d.radar.nursing == null || d.radar.nursing === 0)) return false;
      if (f.hotWater) {
        var hwMode = d.badges.hotWaterMode || (d.badges.hotWater ? 'always' : 'unknown');
        if (facSvc === 'we') {
          if (hwMode !== 'always') return false;
        } else {
          if (hwMode !== 'always' && hwMode !== 'weekday_only') return false;
        }
      }
      if (f.maleOk && !d.badges.maleNursingOk) return false;
      if (f.toeiDirect && d.needsOtherTransit) return false;
      if (f.line && f.line !== 'all') {
        var hasLine = d.stations.some(function (sc) { return sc[0] === f.line; });
        if (!hasLine) return false;
      }
      if (q) {
        var hay = (d.name + ' ' + d.cat + ' ' + d.addr + ' ' + d.stationNotes.join(' ') + ' ' + d.routeText).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  /* 出発駅から近いおすすめ3種類（モール1・公共施設1・遊び場等1）を自動選定（区外不可・休館中を除外） */
  function pickNearbyCompareIds(dests, quickTimes, selectedDate) {
    var groups = ['mall', 'public', 'play'];
    var picked = [];
    groups.forEach(function (g) {
      var best = null;
      var bestScore = 1e9;
      dests.forEach(function (d) {
        if (d.catGroup !== g || d.badges.longClosed) return;
        if (d.badges.residentRestriction === 'ng') return;
        if (selectedDate && checkDestClosedOnDate(d, selectedDate).closed) return;
        var minT = 1e9;
        d.stations.forEach(function (sc) {
          var qt = quickTimes && quickTimes[sc];
          if (qt) {
            var est = qt.min + (d.walkMin != null ? d.walkMin : 10);
            if (est < minT) minT = est;
          }
        });
        /* 同程度なら確認済み軸が多い施設を優先 */
        var known = RADAR_AXES.filter(function (ax) { return d.radar[ax.key] != null; }).length;
        var score = minT - known * 0.5;
        if (score < bestScore) {
          bestScore = score;
          best = d;
        }
      });
      if (best) picked.push(best.id);
    });
    return picked;
  }

  /* ---------- 誠実なSVG 5軸レーダーチャート生成（重ね表示＆個別ミニ表示） ---------- */
  function buildRadarSvg(items, opts) {
    var w = (opts && opts.width) || 400;
    var h = (opts && opts.size) || 335;
    var highlightIdx = opts && opts.highlightIdx != null ? opts.highlightIdx : -1;
    var cx = w / 2;
    var cy = h / 2 + 6;
    var maxR = Math.min(w, h) * 0.275;
    var n = RADAR_AXES.length;
    var list = (items || []).slice(0, 3);

    function pt(axisIdx, val, angleOff) {
      var ang = -Math.PI / 2 + (axisIdx * 2 * Math.PI) / n + (angleOff || 0);
      var r = (val / 3) * maxR;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    }

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + w + ' ' + h + '" class="radar-svg" role="img" aria-label="子連れ設備 5軸レーダーチャート">');

    [1, 2, 3].forEach(function (lv) {
      var pts = [];
      for (var i = 0; i < n; i++) {
        var p = pt(i, lv);
        pts.push(p[0].toFixed(1) + ',' + p[1].toFixed(1));
      }
      parts.push('<polygon points="' + pts.join(' ') + '" fill="' + (lv === 3 ? '#F8FAFC' : 'none') + '" stroke="#CBD5E1" stroke-width="' + (lv === 3 ? '1.5' : '1') + '" stroke-dasharray="' + (lv < 3 ? '3,3' : '') + '"/>');
    });

    for (var i = 0; i < n; i++) {
      var outer = pt(i, 3);
      var lblP = pt(i, 3.8);
      parts.push('<line x1="' + cx.toFixed(1) + '" y1="' + cy.toFixed(1) + '" x2="' + outer[0].toFixed(1) + '" y2="' + outer[1].toFixed(1) + '" stroke="#CBD5E1" stroke-width="1"/>');
      var anchor = Math.abs(lblP[0] - cx) < 10 ? 'middle' : (lblP[0] > cx ? 'start' : 'end');
      var dy = lblP[1] < cy - 10 ? '-4' : (lblP[1] > cy + 10 ? '14' : '4');
      parts.push('<text x="' + lblP[0].toFixed(1) + '" y="' + lblP[1].toFixed(1) + '" dy="' + dy + '" text-anchor="' + anchor + '" class="radar-axis-label">' + esc(RADAR_AXES[i].short) + '</text>');
    }

    [1, 2, 3].forEach(function (lv) {
      var p = pt(0, lv);
      parts.push('<text x="' + (p[0] + 4).toFixed(1) + '" y="' + (p[1] + 3).toFixed(1) + '" class="radar-tick">' + lv + '</text>');
    });

    /* 同値で完全に線が重ならないよう、半径と線幅を段階的にずらす（1番目を少し外側・太め、3番目を内側・点線） */
    var rOffsets = list.length <= 1 ? [0] : (list.length === 2 ? [0.09, -0.09] : [0.11, 0, -0.11]);
    var strokeWidths = [3.2, 2.6, 2.2];

    list.forEach(function (dest, idx) {
      var pal = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
      var vals = RADAR_AXES.map(function (ax) { return dest.radar[ax.key]; });
      var allKnown = vals.every(function (v) { return v != null; });
      var dimmed = highlightIdx >= 0 && highlightIdx !== idx;
      var opacity = dimmed ? '0.18' : '1';
      var rOff = rOffsets[idx] || 0;
      var sw = highlightIdx === idx ? '3.8' : String(strokeWidths[idx] || 2.5);

      parts.push('<g opacity="' + opacity + '">');
      if (allKnown) {
        var polyPts = vals.map(function (v, ai) {
          var p = pt(ai, Math.max(0.14, v + rOff));
          return p[0].toFixed(1) + ',' + p[1].toFixed(1);
        }).join(' ');
        parts.push('<polygon points="' + polyPts + '" fill="' + pal.fill + '" stroke="' + pal.stroke + '" stroke-width="' + sw + '" stroke-dasharray="' + pal.dash + '"/>');
      } else {
        for (var ai = 0; ai < n; ai++) {
          var ni = (ai + 1) % n;
          if (vals[ai] != null && vals[ni] != null) {
            var p1 = pt(ai, Math.max(0.14, vals[ai] + rOff));
            var p2 = pt(ni, Math.max(0.14, vals[ni] + rOff));
            parts.push('<line x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '" stroke="' + pal.stroke + '" stroke-width="' + sw + '" stroke-dasharray="' + pal.dash + '"/>');
          }
        }
      }

      vals.forEach(function (v, ai) {
        if (v != null) {
          var p = pt(ai, Math.max(0.14, v + rOff));
          parts.push('<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4.8" fill="' + pal.stroke + '" stroke="#FFFFFF" stroke-width="1.5"/>');
        } else {
          /* 未確認「?」は軸の外側ガイド上に施設色バッジとして整然と並べる */
          var spread = list.length <= 1 ? 0 : (list.length === 2 ? (idx === 0 ? -0.14 : 0.14) : ((idx - 1) * 0.2));
          var anchorP = pt(ai, 3);
          var qp = pt(ai, 3.22, spread);
          parts.push('<line x1="' + anchorP[0].toFixed(1) + '" y1="' + anchorP[1].toFixed(1) + '" x2="' + qp[0].toFixed(1) + '" y2="' + qp[1].toFixed(1) + '" stroke="' + pal.stroke + '" stroke-width="1" stroke-dasharray="2,2" opacity="0.65"/>');
          parts.push('<circle cx="' + qp[0].toFixed(1) + '" cy="' + qp[1].toFixed(1) + '" r="8.5" fill="#FFFFFF" stroke="' + pal.stroke + '" stroke-width="2"/>');
          parts.push('<text x="' + qp[0].toFixed(1) + '" y="' + (qp[1] + 4).toFixed(1) + '" text-anchor="middle" class="radar-unknown" font-size="11" fill="' + pal.stroke + '">?</text>');
        }
      });
      parts.push('</g>');
    });

    parts.push('</svg>');
    return parts.join('');
  }

  /* 1施設ずつの独立ミニレーダーSVG（並べて形を比べるとき用・重なりゼロ） */
  function buildMiniRadarSvg(dest, palIdx) {
    var w = 276, h = 205;
    var cx = w / 2, cy = h / 2 + 6, maxR = 48, n = RADAR_AXES.length;
    var pal = COMPARE_PALETTE[(palIdx || 0) % COMPARE_PALETTE.length];
    function pt(ai, val) {
      var ang = -Math.PI / 2 + (ai * 2 * Math.PI) / n;
      var r = (val / 3) * maxR;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    }
    var parts = ['<svg viewBox="0 0 ' + w + ' ' + h + '" class="radar-svg-mini" role="img" aria-label="' + esc(dest.name) + 'の5軸レーダー">'];
    [1, 2, 3].forEach(function (lv) {
      var pts = [];
      for (var i = 0; i < n; i++) { var p = pt(i, lv); pts.push(p[0].toFixed(1) + ',' + p[1].toFixed(1)); }
      parts.push('<polygon points="' + pts.join(' ') + '" fill="' + (lv === 3 ? '#F8FAFC' : 'none') + '" stroke="#CBD5E1" stroke-width="1" stroke-dasharray="' + (lv < 3 ? '2,2' : '') + '"/>');
    });
    for (var i = 0; i < n; i++) {
      var outP = pt(i, 3);
      var lblP = pt(i, 3.85);
      parts.push('<line x1="' + cx + '" y1="' + cy + '" x2="' + outP[0].toFixed(1) + '" y2="' + outP[1].toFixed(1) + '" stroke="#CBD5E1" stroke-width="1"/>');
      var anchor = Math.abs(lblP[0] - cx) < 8 ? 'middle' : (lblP[0] > cx ? 'start' : 'end');
      var dy = lblP[1] < cy - 8 ? '-2' : (lblP[1] > cy + 8 ? '11' : '3');
      parts.push('<text x="' + lblP[0].toFixed(1) + '" y="' + lblP[1].toFixed(1) + '" dy="' + dy + '" text-anchor="' + anchor + '" font-size="10.5" font-weight="700" fill="#102A43">' + esc(RADAR_AXES[i].short) + '</text>');
    }
    var vals = RADAR_AXES.map(function (ax) { return dest.radar[ax.key]; });
    var allKnown = vals.every(function (v) { return v != null; });
    if (allKnown) {
      var polyPts = vals.map(function (v, ai) { var p = pt(ai, Math.max(0.15, v)); return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
      parts.push('<polygon points="' + polyPts + '" fill="' + pal.fill + '" stroke="' + pal.stroke + '" stroke-width="2.5"/>');
    } else {
      for (var ai = 0; ai < n; ai++) {
        var ni = (ai + 1) % n;
        if (vals[ai] != null && vals[ni] != null) {
          var p1 = pt(ai, Math.max(0.15, vals[ai]));
          var p2 = pt(ni, Math.max(0.15, vals[ni]));
          parts.push('<line x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '" stroke="' + pal.stroke + '" stroke-width="2.5"/>');
        }
      }
    }
    vals.forEach(function (v, ai) {
      if (v != null) {
        var p = pt(ai, Math.max(0.15, v));
        parts.push('<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.8" fill="' + pal.stroke + '" stroke="#FFFFFF" stroke-width="1.2"/>');
      } else {
        var qp = pt(ai, 3.05);
        parts.push('<circle cx="' + qp[0].toFixed(1) + '" cy="' + qp[1].toFixed(1) + '" r="7" fill="#FFFFFF" stroke="' + pal.stroke + '" stroke-width="1.6"/>');
        parts.push('<text x="' + qp[0].toFixed(1) + '" y="' + (qp[1] + 3.5).toFixed(1) + '" text-anchor="middle" font-size="10" font-weight="900" fill="' + pal.stroke + '">?</text>');
      }
    });
    parts.push('</svg>');
    return parts.join('');
  }

  /* ---------- ほこナビ歩行空間ネットワーク探索（階段あり最短 vs 階段回避） ---------- */
  function dijkstraHokonavi(area, srcIdx, dstIdx, avoidStairs) {
    var n = area.nodes.length;
    if (!area._adj) {
      var adj = new Array(n);
      for (var i = 0; i < n; i++) adj[i] = [];
      area.links.forEach(function (lk) {
        adj[lk[0]].push([lk[1], lk[2], lk[3]]);
        adj[lk[1]].push([lk[0], lk[2], lk[3]]);
      });
      area._adj = adj;
    }
    var adjList = area._adj;
    var dist = new Float64Array(n);
    var prevNode = new Int32Array(n);
    var prevType = new Int32Array(n);
    for (var j = 0; j < n; j++) { dist[j] = 1e18; prevNode[j] = -1; prevType[j] = -1; }
    dist[srcIdx] = 0;

    var heap = [[0, srcIdx]];
    function push(item) {
      heap.push(item);
      var idx = heap.length - 1;
      while (idx > 0) {
        var par = (idx - 1) >> 1;
        if (heap[par][0] <= heap[idx][0]) break;
        var tmp = heap[par]; heap[par] = heap[idx]; heap[idx] = tmp;
        idx = par;
      }
    }
    function pop() {
      var top = heap[0];
      var last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        var idx = 0, len = heap.length;
        while (true) {
          var l = idx * 2 + 1, r = l + 1, sm = idx;
          if (l < len && heap[l][0] < heap[sm][0]) sm = l;
          if (r < len && heap[r][0] < heap[sm][0]) sm = r;
          if (sm === idx) break;
          var tmp = heap[sm]; heap[sm] = heap[idx]; heap[idx] = tmp;
          idx = sm;
        }
      }
      return top;
    }

    while (heap.length) {
      var cur = pop();
      var d = cur[0], u = cur[1];
      if (u === dstIdx) break;
      if (d > dist[u]) continue;
      var nbrs = adjList[u];
      for (var k = 0; k < nbrs.length; k++) {
        var v = nbrs[k][0], w = nbrs[k][1], rt = nbrs[k][2];
        if (avoidStairs && rt === 6) continue;
        var nd = d + w;
        if (nd < dist[v]) {
          dist[v] = nd;
          prevNode[v] = u;
          prevType[v] = rt;
          push([nd, v]);
        }
      }
    }

    if (dist[dstIdx] >= 1e17) return null;
    var coords = [];
    var stairs = 0, elevators = 0, slopes = 0;
    var curN = dstIdx;
    while (curN !== -1) {
      coords.push(area.nodes[curN]);
      if (prevNode[curN] !== -1) {
        var t = prevType[curN];
        if (t === 6) stairs++;
        else if (t === 4) elevators++;
        else if (t === 7) slopes++;
      }
      curN = prevNode[curN];
    }
    coords.reverse();
    return {
      distM: Math.round(dist[dstIdx]),
      stairs: stairs,
      elevators: elevators,
      slopes: slopes,
      coords: coords
    };
  }

  function findHokonaviComparison(area, fromPoiId, toPoiId) {
    var fromPoi = area.pois.filter(function (p) { return p.id === fromPoiId; })[0];
    var toPoi = area.pois.filter(function (p) { return p.id === toPoiId; })[0];
    if (!fromPoi || !toPoi || fromPoi.nodeIdx == null || toPoi.nodeIdx == null) return null;

    var normal = dijkstraHokonavi(area, fromPoi.nodeIdx, toPoi.nodeIdx, false);
    var stepfree = dijkstraHokonavi(area, fromPoi.nodeIdx, toPoi.nodeIdx, true);
    if (!normal) return null;

    var snapTotal = (fromPoi.snapM || 0) + (toPoi.snapM || 0);
    var normalM = normal.distM + snapTotal;
    var stepfreeM = stepfree ? stepfree.distM + snapTotal : null;

    return {
      from: fromPoi,
      to: toPoi,
      snapM: [fromPoi.snapM || 0, toPoi.snapM || 0],
      normal: {
        distM: normalM,
        stairs: normal.stairs,
        elevators: normal.elevators,
        slopes: normal.slopes,
        walk: walkMinFromMeters(normalM),
        coords: normal.coords
      },
      stepfree: stepfree ? {
        distM: stepfreeM,
        stairs: 0,
        elevators: stepfree.elevators,
        slopes: stepfree.slopes,
        walk: walkMinFromMeters(stepfreeM),
        coords: stepfree.coords
      } : null,
      extraDetourM: stepfree ? Math.max(0, stepfreeM - normalM) : null
    };
  }

  function citationText(meta, url, dateStr) {
    var fetched = (meta && meta.staticDataFetchedAt) || '2026-12-28';
    return '出典: 子連れお出かけ診断（' + (url || '') + '、データ取得日 ' + fetched + '、時刻表は ' + ((meta && meta.timetableFetchedAt) || '2026-12-30') + '）。' +
      'このアプリは、以下の著作物を改変して利用しています。' +
      '東京都交通局・公共交通オープンデータ協議会、東京都交通局 鉄道関連情報、クリエイティブ・コモンズ・ライセンス 表示4.0国際（https://creativecommons.org/licenses/by/4.0/deed.ja）／' +
      '東京都交通局・公共交通オープンデータ協議会、東京都交通局 バス関連情報、クリエイティブ・コモンズ・ライセンス 表示4.0国際（https://creativecommons.org/licenses/by/4.0/deed.ja）／' +
      '東京都交通局（東京都オープンデータカタログ）、都営地下鉄 バリアフリー設備一覧、クリエイティブ・コモンズ・ライセンス 表示4.0国際（https://creativecommons.org/licenses/by/4.0/deed.ja）／' +
      '東京都福祉局（東京都オープンデータカタログ）、東京都「赤ちゃん・ふらっと」設置施設一覧、クリエイティブ・コモンズ・ライセンス 表示4.0国際（https://creativecommons.org/licenses/by/4.0/deed.ja）。' +
      'あわせて、国土交通省 歩行空間ネットワークデータ・バリアフリー施設等データ（ほこナビDP、公共データ利用規約 第1.0版）、' +
      'OpenStreetMap contributors（ODbL 1.0）、国土地理院 地理院タイル、および各施設公式案内確認データを利用しています。';
  }

  /* 1つの出発駅から都営全106駅への最短所要時間・乗換回数を一括計算（一覧カード用の高速見積り） */
  function computeAllStationsFrom(index, svc, fromCode, startHour, evXferExtra) {
    if (!fromCode || !index.bySvc[svc]) return {};
    var fromId = index.codeToId && index.codeToId[fromCode];
    if (fromId == null) return {};
    var svcData = index.bySvc[svc];
    var fastPats = svcData.fastPats;
    var stopPatIdx = svcData.stopPatIdx;
    var stopPatPos = svcData.stopPatPos;
    var xferById = index.xferById;
    var idToCode = index.idToCode;
    var N = index.N;
    var sc = index._scratch;

    var extraPerEv = Math.max(0, (evXferExtra || 0) / 2);
    var sameLineAdd = 2 + Math.round(extraPerEv * 0.8);
    var depMin = startHour * 60 + 10;
    var INF = 1000000000;

    var bestAny = sc.bestAny;
    var bestXfer = sc.bestXfer;
    var roundArr = sc.roundArr;
    var marked = sc.marked;
    var nextMarked = sc.nextMarked;
    var inNextMarked = sc.inNextMarked;
    var patEarliest = sc.patEarliest;

    bestAny.fill(INF);
    bestXfer.fill(0);
    roundArr[0].fill(INF);
    bestAny[fromId] = depMin;
    roundArr[0][fromId] = depMin;
    marked[0] = fromId;
    var markedLen = 1;

    for (var k = 1; k <= 3; k++) {
      var prevArr = roundArr[k - 1];
      var curArr = roundArr[k];
      curArr.fill(INF);
      var nextMarkedLen = 0;

      var minPat = 1000000;
      var maxPat = -1;
      for (var mi = 0; mi < markedLen; mi++) {
        var stId = marked[mi];
        var spIdx = stopPatIdx[stId];
        var spPos = stopPatPos[stId];
        for (var ei = 0, elen = spIdx.length; ei < elen; ei++) {
          var pIdx = spIdx[ei];
          var pPos = spPos[ei];
          var curE = patEarliest[pIdx];
          if (curE < 0 || pPos < curE) {
            patEarliest[pIdx] = pPos;
            if (pIdx < minPat) minPat = pIdx;
            if (pIdx > maxPat) maxPat = pIdx;
          }
        }
      }

      for (var patIdx = minPat; patIdx <= maxPat; patIdx++) {
        var startPos = patEarliest[patIdx];
        if (startPos < 0) continue;
        patEarliest[patIdx] = -1;

        var pat = fastPats[patIdx];
        var stopIds = pat.stopIds;
        var arrOffs = pat.arrOffs;
        var depOffs = pat.depOffs;
        var deps = pat.deps;
        var depsLen = deps.length;

        var boardTripDep = -1;
        var boardPos = -1;

        for (var pos = startPos, slen = stopIds.length; pos < slen; pos++) {
          var c = stopIds[pos];
          if (boardTripDep >= 0 && pos > boardPos) {
            var arrT = boardTripDep + arrOffs[pos];
            if (arrT < bestAny[c]) {
              bestAny[c] = arrT;
              bestXfer[c] = k - 1;
              curArr[c] = arrT;
              if (!inNextMarked[c]) {
                inNextMarked[c] = 1;
                nextMarked[nextMarkedLen++] = c;
              }
            }
          }
          var pArrT = prevArr[c];
          if (pArrT < INF) {
            var readyT = pArrT + (k > 1 ? sameLineAdd : 0);
            var needTripDep = readyT - depOffs[pos];
            var lo = 0, hi = depsLen;
            while (lo < hi) {
              var mid = (lo + hi) >> 1;
              if (deps[mid] < needTripDep) lo = mid + 1;
              else hi = mid;
            }
            if (lo < depsLen) {
              var cand = deps[lo];
              if (boardTripDep < 0 || cand < boardTripDep) {
                boardTripDep = cand;
                boardPos = pos;
              }
            }
          }
        }
      }

      if (k < 3) {
        var rideCountCur = nextMarkedLen;
        for (var ri = 0; ri < rideCountCur; ri++) {
          var rc = nextMarked[ri];
          var xfers = xferById[rc];
          if (!xfers) continue;
          var baseArr = curArr[rc];
          for (var xi = 0, xlen = xfers.length; xi < xlen; xi++) {
            var xf = xfers[xi];
            var arrAtTarget = baseArr + xf.baseMin + Math.round(xf.evCount * extraPerEv);
            var toId = xf.toId;
            if (arrAtTarget < bestAny[toId]) {
              bestAny[toId] = arrAtTarget;
              bestXfer[toId] = k;
              curArr[toId] = arrAtTarget;
              if (!inNextMarked[toId]) {
                inNextMarked[toId] = 1;
                nextMarked[nextMarkedLen++] = toId;
              }
            }
          }
        }
      }

      for (var nm = 0; nm < nextMarkedLen; nm++) {
        var stM = nextMarked[nm];
        marked[nm] = stM;
        inNextMarked[stM] = 0;
      }
      markedLen = nextMarkedLen;
      if (!markedLen) break;
    }

    var out = {};
    for (var i = 0; i < N; i++) {
      if (bestAny[i] < INF) {
        out[idToCode[i]] = {
          min: bestAny[i] - depMin,
          transfers: bestXfer[i] || 0
        };
      }
    }
    return out;
  }

  return {
    SPEED: SPEED,
    RADAR_AXES: RADAR_AXES,
    COMPARE_PALETTE: COMPARE_PALETTE,
    ODPT_NOTICE: ODPT_NOTICE,
    JP_HOLIDAYS: JP_HOLIDAYS,
    esc: esc,
    formatMin: formatMin,
    formatMinRange: formatMinRange,
    formatOsmLevel: formatOsmLevel,
    formatExitTitle: formatExitTitle,
    normalizeDayType: normalizeDayType,
    resolveScheduleForDate: resolveScheduleForDate,
    resolveBusLinkSchedule: resolveBusLinkSchedule,
    inferServiceFromDate: inferServiceFromDate,
    checkDestClosedOnDate: checkDestClosedOnDate,
    median: median,
    getSameNameStationCodes: getSameNameStationCodes,
    resolveRideDirKey: resolveRideDirKey,
    resolveStationEvForMemo: resolveStationEvForMemo,
    resolveTransferForMemo: resolveTransferForMemo,
    resolveTransferRouteGuide: resolveTransferRouteGuide,
    buildTimetableIndex: buildTimetableIndex,
    planSubwayTrip: planSubwayTrip,
    evaluateSubwayWindow: evaluateSubwayWindow,
    findLatestTripArrivingBy: findLatestTripArrivingBy,
    computeAllStationsFrom: computeAllStationsFrom,
    estimateQuickCardAccess: estimateQuickCardAccess,
    convertWalkMin: convertWalkMin,
    walkMinFromMeters: walkMinFromMeters,
    calcStationEvTimes: calcStationEvTimes,
    checkFlatOpenAt: checkFlatOpenAt,
    estimateStrollerJourney: estimateStrollerJourney,
    computeDepartureAdvice: computeDepartureAdvice,
    filterDestinations: filterDestinations,
    pickNearbyCompareIds: pickNearbyCompareIds,
    buildRadarSvg: buildRadarSvg,
    buildMiniRadarSvg: buildMiniRadarSvg,
    findHokonaviComparison: findHokonaviComparison,
    citationText: citationText
  };
});
