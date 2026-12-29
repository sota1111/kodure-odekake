/* 子連れお出かけ診断（都営4路線 ベビーカーお出かけナビ）UI制御 */
(function () {
  'use strict';

  var L = window.KodureLib;
  var esc = L.esc;

  var LINE_COLOR = { A: '#FF535F', I: '#0067B0', S: '#6F8A00', E: '#CF3366' };
  var LINE_NAME = { A: '浅草線', I: '三田線', S: '新宿線', E: '大江戸線' };
  var STORAGE_KEY = 'kodure_prefs_v5';

  function getTodayIso() {
    var now = new Date();
    var y = now.getFullYear();
    var m = ('0' + (now.getMonth() + 1)).slice(-2);
    var d = ('0' + now.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }

  function addDaysIso(iso, days) {
    var p = iso.split('-');
    var dt = new Date(+p[0], +p[1] - 1, +p[2] + days);
    return dt.getFullYear() + '-' + ('0' + (dt.getMonth() + 1)).slice(-2) + '-' + ('0' + dt.getDate()).slice(-2);
  }

  function nextWeekdayIso(baseIso, targetDow) {
    var p = baseIso.split('-');
    var dt = new Date(+p[0], +p[1] - 1, +p[2]);
    var diff = (targetDow - dt.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    return addDaysIso(baseIso, diff);
  }

  var DEFAULT_TODAY = getTodayIso();
  var INIT_DATE_INFO = L.resolveScheduleForDate(DEFAULT_TODAY, 'sun');

  var STATE = {
    appData: null,
    timetable: null,
    ttIndex: null,
    hokonavi: null,

    step: 'explore',          /* 'explore' | 'route' | 'map' */
    exploreSubtab: 'browse',  /* 'browse' | 'compare' */
    origin: 'S-01',           /* 出発駅（localStorageで保存） */
    selectedDate: DEFAULT_TODAY,
    dayType: INIT_DATE_INFO ? INIT_DATE_INFO.dayType : 'sun', /* 'wd' 平日 | 'sat' 土曜 | 'sun' 日曜・休日 */
    svc: INIT_DATE_INFO ? INIT_DATE_INFO.trainSvc : 'we',     /* 地下鉄用 'we' 土休日 | 'wd' 平日 */
    evWait: 5,                /* 仮定: エレベーター1回あたりの所要仮定（分・遅刻防止のため大きめ初期値） */

    /* STEP 1 */
    catGroup: 'all',
    filters: {
      hideClosed: true,
      hideClosedOnDate: false,
      excludeResidentNg: false,
      foodCourt: false,
      indoorPlay: false,
      infantArea: false,
      diaper: false,
      nursing: false,
      hotWater: false,
      maleOk: false,
      toeiDirect: false
    },
    query: '',
    lineFilter: 'all',
    sortBy: 'time',
    compareIds: [],           /* 比較中施設ID（最大3件・初期は空） */
    radarHighlightIdx: -1,
    radarViewMode: 'overlay', /* 'overlay' | 'side' */
    quickTimes: {},
    exploreDirty: false,

    /* STEP 2 */
    routeTargetType: 'dest',  /* 'dest' | 'station' */
    routeDestId: 0,
    routeDestExplicit: false, /* ユーザーが明示的に施設を診断へ選んだか */
    routeToStation: 'A-20',
    routeDir: 'out',          /* 'out' | 'ret' */
    routeTimeMode: 'arrive',  /* 'arrive' | 'depart' */
    routePlanChoice: 'mid',   /* 'mid' | 'safe' */
    arriveTimeMin: 11 * 60,   /* 行き・着きたい時刻の記憶 */
    departTimeMin: 15 * 60,   /* 帰り・出発時刻の記憶 */
    lastRouteStations: [],

    /* STEP 3 */
    mapMode: 'station',       /* 'station' | 'hokonavi' | 'overview' */
    mapStationCode: 'S-01',
    hokoArea: 'shinjuku',     /* 'shinjuku' | 'ueno' */
    hokoPresetId: 'sj-1',
    showHokoNet: true,
    showHokoOsm: true,
    showHokoToilet: true,
    map: null,
    mapReady: false,
    mapBoundLayers: {},
    popup: null
  };

  function $(id) { return document.getElementById(id); }

  function scrollToElement(el) {
    if (!el) return;
    setTimeout(function () {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {
        var top = el.getBoundingClientRect().top + window.pageYOffset - 84;
        window.scrollTo(0, Math.max(0, top));
      }
    }, 30);
  }

  function getActiveSchedule() {
    var trainCal = STATE.appData && STATE.appData.meta && STATE.appData.meta.trainCalendar;
    var busCal = STATE.appData && STATE.appData.meta && STATE.appData.meta.busCalendar;
    return L.resolveScheduleForDate(STATE.selectedDate, STATE.dayType, trainCal, busCal);
  }

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var p = JSON.parse(raw);
      if (p.origin && STATE.appData && STATE.appData.stations[p.origin]) {
        STATE.origin = p.origin;
        STATE.mapStationCode = p.origin;
      }
      if (typeof p.selectedDate === 'string') STATE.selectedDate = p.selectedDate;
      if (p.dayType === 'wd' || p.dayType === 'sat' || p.dayType === 'sun') {
        STATE.dayType = p.dayType;
      } else if (p.svc === 'wd' || p.svc === 'we') {
        STATE.dayType = p.svc === 'wd' ? 'wd' : 'sun';
      }
      if (typeof p.evWait === 'number' && p.evWait >= 1 && p.evWait <= 8) STATE.evWait = p.evWait;
    } catch (e) {}
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        origin: STATE.origin,
        selectedDate: STATE.selectedDate,
        dayType: STATE.dayType,
        svc: STATE.svc,
        evWait: STATE.evWait
      }));
    } catch (e) {}
  }

  function lineBadge(code, labelOverride) {
    var l = code[0];
    return '<span class="line-badge" style="background:' + (LINE_COLOR[l] || '#486581') + '">' +
      esc(labelOverride || (LINE_NAME[l] + ' ' + code)) + '</span>';
  }

  function axisScoreText(axKey, val, dest) {
    if (val == null) return '未確認';
    if (axKey === 'dining') {
      if (dest && dest.badges && dest.badges.diningShort) return dest.badges.diningShort;
      return val === 3 ? 'フードコート' : (val === 2 ? '飲食可' : (val === 1 ? '一部可' : '不可'));
    }
    if (axKey === 'play') {
      return val === 3 ? '遊び場あり' : (val === 2 ? '体験・対象確認' : 'なし');
    }
    if (axKey === 'diaper') {
      return val === 3 ? '複数・充実' : (val === 2 ? 'あり' : (val === 1 ? '条件付' : 'なし'));
    }
    if (axKey === 'nursing') {
      if (val === 3 && dest && dest.badges && dest.badges.maleAccess === 'unknown') {
        return '充実(パパ未確認)';
      }
      return val === 3 ? '充実' : (val === 2 ? 'あり' : (val === 1 ? '一部・外' : 'なし'));
    }
    return val === 3 ? 'あり' : (val === 2 ? '条件付' : (val === 1 ? '一部' : 'なし'));
  }

  function scoreDots(val) {
    if (val == null) return '<span class="val-unknown">? 未確認</span>';
    var full = '';
    for (var i = 0; i < 3; i++) full += (i < val ? '●' : '○');
    return full;
  }

  function cleanDisplayText(v) {
    if (!v) return '';
    var s = String(v);
    s = s.replace(/都登録116は東園分/g, '東京都の授乳・おむつ替え施設登録（116番）は東園分');
    s = s.replace(/TOTTE会員/g, 'TOTTE会員（施設独自の会員制度・詳細は公式出典参照）');
    s = s.replace(/日別カレンダー制/g, '日別カレンダー制（日によって時間が変わるため公式カレンダーで確認）');
    return s;
  }

  function formatDetailVal(v, fieldName) {
    if (!v || v === '確認できない') return '<span class="val-unknown">未確認（公式案内なし）</span>';
    if (v === '都の登録設備') {
      return '設置あり（東京都の授乳・おむつ替え施設「赤ちゃん・ふらっと」登録／詳細な場所・個室数は未確認）';
    }
    if (v === '都登録・施錠可') {
      return '設置あり（東京都の授乳・おむつ替え施設「赤ちゃん・ふらっと」登録・施錠できる個室あり）';
    }
    if (fieldName === 'エレベーター' && v.indexOf('施設内は確認できない') >= 0) {
      var stPart = v.replace(/。?施設内は確認できない/, '').trim();
      return '<span class="val-unknown">館内は未確認</span>' + (stPart ? '（最寄り駅情報：' + esc(cleanDisplayText(stPart)) + '）' : '');
    }
    return esc(cleanDisplayText(v));
  }

  function hotWaterBadgeHtml(d, svc) {
    var mode = d.badges.hotWaterMode || (d.badges.hotWater ? 'always' : (d.badges.noHotWater ? 'none' : 'unknown'));
    if (mode === 'always') return '<span class="tag tag-info">調乳のお湯あり</span>';
    if (mode === 'weekday_only') {
      return svc === 'wd'
        ? '<span class="tag tag-info">調乳のお湯あり（平日のみ・土日祝なし）</span>'
        : '<span class="tag tag-warn">土日祝はお湯なし（平日はあり）</span>';
    }
    if (mode === 'none') return '<span class="tag tag-warn">給湯なし</span>';
    return '';
  }

  function residentBadgeHtml(d) {
    var rr = d.badges.residentRestriction;
    if (rr === 'ng') return '<span class="tag tag-danger">⚠ 区内在住・在学のみ（区外不可）</span>';
    if (rr === 'ok') return '<span class="tag tag-ok">区外在住も利用可</span>';
    if (rr === 'unknown') return '<span class="tag tag-warn" title="公式案内に区外在住の人が使えるか記載がないため、別の区から行く場合は事前確認が安心です">区外在住でも使えるかは未確認</span>';
    return '';
  }

  function reservationBadgeHtml(d) {
    var rm = d.badges.reservationMode;
    if (rm === 'ticket_weekend') return '<span class="tag tag-warn">⚠ ' + esc(d.badges.reservationShort || '土日祝は当日整理券') + '</span>';
    if (rm === 'required') return '<span class="tag tag-warn">⚠ ' + esc(d.badges.reservationShort || '事前予約が必要') + '</span>';
    return '';
  }

  function plainEvGround(bf) {
    if (!bf) return '記載なし';
    if (bf.sameFloorGround) return '地上と改札は同じ階（エレベーター不要）';
    if (bf.timeLimit && bf.evGround.indexOf('時間制限') >= 0) return 'エレベーターあり（時間帯により使えない出口あり）';
    return bf.evGround && bf.evGround !== '記載なし' ? 'エレベーターあり' : '記載なし';
  }

  function plainEvPlatform(bf) {
    if (!bf) return '記載なし';
    if (bf.noPlatformEv) return 'ホームへのエレベーターなし（2026年1月交通局評価で未整備・階段昇降機あり）';
    if (bf.sameFloorPlatform) return '改札とホームは同じ階（エレベーター不要）';
    if (bf.stairLift) return '階段昇降機（エレベーター記載なし・要事前確認）';
    if (bf.timeLimit && bf.evPlatform.indexOf('時間制限') >= 0) return 'エレベーターあり（時間帯制限あり）';
    return bf.evPlatform && bf.evPlatform !== '記載なし' ? 'エレベーターあり' : '記載なし';
  }

  function plainPlatformType(bf) {
    if (!bf || !bf.platform) return '';
    if (bf.platform === '島式2面') return 'ホーム2面（方面・番線ごとにエレベーターが分かれる場合があります）';
    if (bf.platform.indexOf('島式') >= 0) return '上下線同じホーム（1か所のエレベーターで両方向へ）';
    if (bf.platform.indexOf('相対式') >= 0) return '方面ごとに別ホーム（乗る方面のエレベーターを確認）';
    if (bf.platform.indexOf('上下式') >= 0) return '上下2層ホーム（方面ごとに階が異なります）';
    return bf.platform;
  }

  function plainOneRoute(bf) {
    if (!bf) return '';
    if (bf.noPlatformEv) return 'エレベーターだけではホームへ行けません（階段昇降機あり・要事前確認）';
    if (bf.oneRoutePlain) return bf.oneRoutePlain;
    if (bf.oneRoute === '○') return 'エレベーターだけで地上〜ホームへ移動可';
    if (bf.stairLift) return '階段昇降機を含む経路（ベビーカーでは原則そのまま乗れないため事前に駅へ確認推奨）';
    return '出口により条件あり（詳細は下のエレベーター案内・駅構内図を確認）';
  }

  function certBadgeHtml(cert) {
    if (cert === 'discrepancy') return '<span class="tag tag-danger">⚠ 資料間で食い違い</span>';
    if (cert === 'single_nonofficial') return '<span class="tag tag-warn">非公式1資料のみ（要現地確認）</span>';
    if (cert === 'single_official') return '<span class="tag tag-info">公式1資料で確認</span>';
    if (cert === 'multi') return '<span class="tag tag-ok">資料2つ以上で確認</span>';
    return '<span class="tag tag-muted">未確認</span>';
  }

  function renderSourcesListHtml(sources) {
    if (!sources || !sources.length) return '';
    return '<div class="ev-source-links">' + sources.map(function (s, idx) {
      var lbl = (s.label || '出典') + (s.official ? '（公式）' : '') + (s.date ? '・' + s.date : '');
      return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc((idx + 1) + '. ' + lbl) + ' ↗</a>';
    }).join('') + '</div>';
  }

  /* 「地下1階：地下2階の7号車付近」のような読みにくい連結を避け、どことどこをつなぐかを明快に整形 */
  function formatPlatformGuideLine(p, sameFloorPlatform) {
    var gate = String(p.gate || '').trim();
    var pos = String(p.pos || '').trim();
    var dirTxt = p.dir ? ('［対象：' + p.dir + '］') : '';
    var isFloorOnly = /^(?:地下\d+階|\d+階|地上階)$/.test(gate);

    if (sameFloorPlatform) {
      var gateLbl = gate
        ? (gate.indexOf('改札') >= 0 || gate.indexOf('ホーム') >= 0 ? gate : (gate + '改札'))
        : '';
      return (gateLbl ? ('<strong>' + esc(gateLbl) + '：</strong>') : '') +
        esc(pos) + (dirTxt ? ' ' + esc(dirTxt) : '');
    }

    var headHtml = '';
    if (isFloorOnly) {
      headHtml = '<strong>改札（' + esc(gate) + '） ↔ ホーム：</strong>';
    } else if (gate) {
      var gText = (gate.indexOf('改札') >= 0 || gate.indexOf('方面') >= 0 || gate.indexOf('口') >= 0) ? gate : (gate + '改札');
      headHtml = '<strong>' + esc(gText) + ' ↔ ホーム：</strong>';
    }
    return headHtml + esc(pos) + (dirTxt ? ' ' + esc(dirTxt) : '');
  }

  /* 全106駅の公開資料調査（地上↔改札・改札↔ホーム号車・間違えやすい出口・確かさ・出典）を分かりやすく描画 */
  function renderEvGuideBlock(st, activeDirKey) {
    var eg = st && st.evGuide;
    if (!eg) return '';
    var bf = st.bf || {};
    var sameFloorPlatform = !!bf.sameFloorPlatform;

    var headerTags = ['<span class="tag tag-muted">公開資料調査・現地未確認</span>'];
    if (eg.noPlatformEv) {
      headerTags.push('<span class="tag tag-danger">⚠ ホームEVなし</span>');
    }
    if (eg.hasDiscrepancy) {
      headerTags.push('<span class="tag tag-danger">⚠ 資料間に食い違いあり</span>');
    }
    if (eg.groundSingleNonOfficial) {
      headerTags.push('<span class="tag tag-warn">⚠ 公式以外の資料1つのみ（要現地確認）</span>');
    } else if (eg.hasOfficialSource) {
      headerTags.push('<span class="tag tag-info">公式資料を含む確認</span>');
    }

    var groundHtml = '';
    if (eg.ground && eg.ground.length) {
      groundHtml = '<div class="ev-guide-section">' +
        '<div class="ev-guide-subhead">地上 ↔ 改札のエレベーター（出口の目印）</div>' +
        '<ul class="ev-exit-list">' + eg.ground.map(function (g) {
          var badgeCls = (g.cert === 'discrepancy' || g.timeDiscrepancy) ? ' is-warn' : '';
          var matchTag = (activeDirKey && g.dirScope && g.dirScope === activeDirKey)
            ? '<span class="tag tag-ok" style="margin-right:4px">✓ 今回の方面</span>'
            : '';
          var timeLine = g.timeLimit
            ? '<span class="ev-time-line is-limit">⏰ 使える時間：' + esc(g.timeLimit) + '</span>'
            : '<span class="ev-time-line">⏰ 使える時間：未確認（現地・公式案内で確認）</span>';
          return '<li class="ev-exit-item">' +
            matchTag +
            '<span class="ev-exit-badge' + badgeCls + '">' + esc(g.exit || '番号未確認') + '</span>' +
            '<span>' + esc(g.place || '場所の詳細未確認') + '</span> ' +
            certBadgeHtml(g.cert) +
            timeLine +
          '</li>';
        }).join('') + '</ul>' +
      '</div>';
    }

    var platSubhead = sameFloorPlatform
      ? '改札とホームの位置関係（同じ階・エレベーター不要）'
      : '改札 ↔ ホームのエレベーター（号車・位置の目安）';

    var platHtml = '';
    if (eg.platform && eg.platform.length) {
      platHtml = '<div class="ev-guide-section">' +
        '<div class="ev-guide-subhead">' + esc(platSubhead) + '</div>' +
        '<ul class="ev-exit-list">' + eg.platform.map(function (p) {
          var badgeCls = eg.noPlatformEv ? ' is-danger' : '';
          var matchTag = (activeDirKey && p.dirScope && p.dirScope === activeDirKey)
            ? '<span class="tag tag-ok" style="margin-right:4px">✓ 今回の方面</span>'
            : '';
          return '<li class="ev-exit-item">' +
            matchTag +
            (eg.noPlatformEv ? '<span class="ev-exit-badge' + badgeCls + '">ホームEVなし</span>' : '') +
            (sameFloorPlatform ? '<span class="tag tag-ok" style="margin-right:6px">同じ階（EV不要）</span>' : '') +
            formatPlatformGuideLine(p, sameFloorPlatform) + ' ' +
            certBadgeHtml(p.cert) +
          '</li>';
        }).join('') + '</ul>' +
        (eg.needsPlatformCheck
          ? '<div class="ev-platform-check-note">ℹ <strong>発車番線について：</strong>乗る電車が何番線から出るかは時刻表データに含まれていません。改札付近の発車案内表示で番線を確かめてから、該当番線側のエレベーターへ進んでください。</div>'
          : '') +
      '</div>';
    } else {
      var fallbackPlat = bf.stairLift
        ? '改札〜ホームのエレベーター記載なし（階段昇降機あり・要事前確認）'
        : (sameFloorPlatform
          ? '改札とホームは同じ階のためエレベーター不要です（方面ごとの改札位置は構内図で確認）'
          : '都営公式の駅設備一覧ではエレベーターあり（具体的な号車・位置は未確認）');
      platHtml = '<div class="ev-guide-section">' +
        '<div class="ev-guide-subhead">' + esc(platSubhead) + '</div>' +
        '<div class="ev-exit-item">' + esc(fallbackPlat) + '</div>' +
      '</div>';
    }

    var cautionHtml = '';
    if (eg.cautions && eg.cautions.length) {
      var isDangerCaution = (st.code === 'I-08' || st.code === 'A-07');
      cautionHtml = '<div class="ev-caution-box' + (isDangerCaution ? ' is-danger' : '') + '">' +
        '<strong>⚠ 間違えやすい出口・閉鎖などの注意：</strong>' +
        '<ul style="margin:4px 0 0 18px;padding:0">' + eg.cautions.map(function (w) {
          return '<li>' + (w.exit ? '<strong>' + esc(w.exit) + '：</strong>' : '') + esc(w.text) + ' ' + certBadgeHtml(w.cert) + '</li>';
        }).join('') + '</ul>' +
      '</div>';
    }

    var metaDetailsHtml = '<details class="ev-meta-details">' +
      '<summary>確認できていないこと・出典資料を見る（出典 ' + (eg.sources ? eg.sources.length : 0) + '件／現地未確認）</summary>' +
      '<div class="ev-meta-body">' +
        '<div><strong>現地確認：</strong>未確認（公開資料にもとづく整理です。工事や最新の変更は駅構内図・現地表示をご確認ください）</div>' +
        (eg.unknowns && eg.unknowns.length ? '<div style="margin-top:4px"><strong>確認できていないこと：</strong>' + esc(eg.unknowns.join(' ／ ')) + '</div>' : '') +
        (eg.note ? '<div style="margin-top:4px"><strong>補足メモ：</strong>' + esc(eg.note) + '</div>' : '') +
        '<div style="margin-top:6px"><strong>出典：</strong>' + renderSourcesListHtml(eg.sources) + '</div>' +
      '</div>' +
    '</details>';

    return '<div class="ev-guide-box">' +
      '<div class="ev-guide-head">' +
        '<span class="ev-guide-title">🛗 この駅のエレベーター案内（出口・改札・号車）</span>' +
        '<div class="badge-row">' + headerTags.join('') + '</div>' +
      '</div>' +
      groundHtml +
      platHtml +
      cautionHtml +
      metaDetailsHtml +
    '</div>';
  }

  /* 9組の乗り換え：方面ごとのエレベーター道順ステップ・号車目安・出典を描画 */
  function renderTransferGuideStepsHtml(guide) {
    if (!guide) return '';
    var tags = [];
    if (guide.evOnlyUnconfirmed) {
      tags.push('<span class="tag tag-danger">⚠ EVのみの経路未確認（階段昇降機）</span>');
    } else {
      tags.push('<span class="tag tag-real">エレベーター計 ' + guide.evCount + '回</span>');
    }
    if (guide.ground === 'yes') tags.push('<span class="tag tag-danger">⚠ 一度地上へ出て歩く</span>');
    else if (guide.ground === 'no') tags.push('<span class="tag tag-info">地上に出ない（地下移動）</span>');
    else tags.push('<span class="tag tag-muted">地上経由の有無は未確認</span>');

    if (guide.outsideGate === 'yes') {
      tags.push('<span class="tag tag-warn">' + (guide.needsStaff ? '⚠ 改札外へ出る（駅員に申告）' : '⚠ 一度改札外へ出る') + '</span>');
    } else if (guide.outsideGate === 'no') {
      tags.push('<span class="tag tag-ok">改札内移動</span>');
    } else {
      tags.push('<span class="tag tag-muted">改札通過手順は未確認</span>');
    }
    if (guide.stepFreeUnconfirmed) tags.push('<span class="tag tag-warn">⚠ 地下通路途中の段差未確認</span>');
    if (guide.viaOtherPlatform) tags.push('<span class="tag tag-warn">反対方面ホーム・連絡階を経由</span>');
    tags.push(certBadgeHtml(guide.cert));
    tags.push('<span class="tag tag-muted">現地未確認</span>');

    var stepsHtml = '<ol class="xfer-steps-list">' + (guide.steps || []).map(function (st, idx) {
      var singleBadge = st.cert === 'single_nonofficial' ? ' <span class="tag tag-muted">1資料のみ</span>' : '';
      return '<li class="xfer-step-item">' +
        '<span class="xfer-step-num">' + (idx + 1) + '</span>' +
        '<span>' + esc(st.text) + singleBadge + '</span>' +
      '</li>';
    }).join('') + '</ol>';

    var carHintsHtml = '';
    if (guide.carHints && guide.carHints.length) {
      carHintsHtml = '<div class="car-hints-box">' +
        '<strong>🚃 エレベーターに近い号車・ホーム位置の目安（駅調査データより）：</strong>' +
        '<ul>' + guide.carHints.map(function (ch) {
          var srcTag = ch.cert === 'unknown' ? '<span class="tag tag-muted">号車未確認</span>' : certBadgeHtml(ch.cert);
          return '<li>' + esc(ch.text) + ' ' + srcTag + '</li>';
        }).join('') + '</ul>' +
      '</div>';
    }

    var boxCls = guide.evOnlyUnconfirmed ? ' is-danger' : '';
    return '<div class="xfer-steps-box' + boxCls + '">' +
      '<div style="font-weight:800;font-size:0.94rem;color:' + (guide.evOnlyUnconfirmed ? '#991B1B' : '#9A3412') + '">' +
        'エレベーター乗換の道順（' + esc(guide.dirLabel || '') + '）' +
      '</div>' +
      '<div class="badge-row" style="margin-top:6px">' + tags.join('') + '</div>' +
      stepsHtml +
      carHintsHtml +
      (guide.note ? '<div class="xfer-note-line">' + esc(guide.note) + '</div>' : '') +
      '<details class="ev-meta-details">' +
        '<summary>この乗り換えで確認できていないこと・出典を見る（出典 ' + (guide.sources ? guide.sources.length : 0) + '件）</summary>' +
        '<div class="ev-meta-body">' +
          '<div><strong>現地確認：</strong>未確認（公開資料の調査による案内です。エレベーターの待ち時間・乗換所要時間の実測はありません）</div>' +
          (guide.unknowns && guide.unknowns.length ? '<div style="margin-top:4px"><strong>確認できていないこと：</strong>' + esc(guide.unknowns.join(' ／ ')) + '</div>' : '') +
          '<div style="margin-top:6px"><strong>出典：</strong>' + renderSourcesListHtml(guide.sources) + '</div>' +
        '</div>' +
      '</details>' +
    '</div>';
  }

  function formatTimeInputValue(mins) {
    var mm = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
    var h = Math.floor(mm / 60);
    var r = mm % 60;
    return (h < 10 ? '0' : '') + h + ':' + (r < 10 ? '0' : '') + r;
  }

  function stationOfficialLinkLabel(st) {
    if (st && st.officialUrlVerified) {
      return '都営公式「' + st.name + '駅」の構内図・エレベーターを見る ↗';
    }
    return '都営公式「各駅情報」一覧から「' + (st ? st.name : '') + '」の構内図を見る ↗';
  }

  function stationOfficialHint(st) {
    if (st && st.officialUrlVerified) {
      return '上の「都営公式『' + st.name + '駅』の構内図」';
    }
    return '上の「都営公式『各駅情報』一覧」（一覧から『' + (st ? st.name : '') + '』を選択）';
  }

  function maleAccessBadgeHtml(d) {
    var ma = d.badges.maleAccess;
    if (ma === 'ok') return '<span class="tag tag-ok">パパも利用可（確認済）</span>';
    if (ma === 'partial') return '<span class="tag tag-ok">' + esc(d.badges.maleAccessNote) + '</span>';
    if (ma === 'female_part') return '<span class="tag tag-warn">奥の授乳区画は女性専用</span>';
    if (ma === 'ng') return '<span class="tag tag-danger">授乳室は男性入室不可</span>';
    return '';
  }

  function formatIsoDateJa(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    return Number(m[1]) + '年' + Number(m[2]) + '月' + Number(m[3]) + '日';
  }

  /* ---------- 初期化 & データ読込 ---------- */
  function init() {
    $('footer-odpt-notice').textContent = L.ODPT_NOTICE;
    bindStaticEvents();

    Promise.all([
      fetch('data/app_data.json').then(function (r) { if (!r.ok) throw new Error('app_data ' + r.status); return r.json(); }),
      fetch('data/timetable.json').then(function (r) { if (!r.ok) throw new Error('timetable ' + r.status); return r.json(); }),
      fetch('data/hokonavi.json').then(function (r) { if (!r.ok) throw new Error('hokonavi ' + r.status); return r.json(); })
    ]).then(function (res) {
      STATE.appData = res[0];
      STATE.timetable = res[1];
      STATE.hokonavi = res[2];
      STATE.ttIndex = L.buildTimetableIndex(STATE.timetable, STATE.appData.transfers, STATE.appData.stations);
      var fEl = $('footer-data-fetched');
      if (fEl && STATE.appData && STATE.appData.meta && STATE.appData.meta.staticDataFetchedAt) {
        fEl.textContent = 'データ取得日：都営地下鉄・都営バスの時刻表 ' + formatIsoDateJa(STATE.appData.meta.timetableFetchedAt) + '、ほか ' + formatIsoDateJa(STATE.appData.meta.staticDataFetchedAt);
      }

      loadPrefs();
      syncControlsFromState();

      $('load-banner').hidden = true;
      populateStationSelects();
      populateDestSelect();
      recomputeQuickTimes();
      syncShortcutHighlight();
      syncDefaultHokoArea();
      renderAll();
    }).catch(function (err) {
      var b = $('load-banner');
      b.hidden = false;
      b.innerHTML = 'データの読み込みに失敗しました（' + esc(err && err.message) + '）。<code>python3 build.py</code> を実行してから開いてください。';
    });
  }

  function syncControlsFromState() {
    var sched = getActiveSchedule();
    STATE.svc = sched.trainSvc;
    if (sched.hasDate) STATE.dayType = sched.dayType;

    var dateInp = $('global-date');
    var dateBadge = $('global-date-badge');
    if (dateInp) dateInp.value = STATE.selectedDate || '';
    if (dateBadge) {
      dateBadge.textContent = sched.badgeText;
    }
    var todayIso = getTodayIso();
    var tomIso = addDaysIso(todayIso, 1);
    var satIso = nextWeekdayIso(todayIso, 6);
    var sunIso = nextWeekdayIso(todayIso, 0);
    document.querySelectorAll('.chip-date').forEach(function (b) {
      var pr = b.getAttribute('data-date-preset');
      var on = (pr === 'today' && STATE.selectedDate === todayIso) ||
        (pr === 'tomorrow' && STATE.selectedDate === tomIso) ||
        (pr === 'sat' && STATE.selectedDate === satIso) ||
        (pr === 'sun' && STATE.selectedDate === sunIso) ||
        (pr === 'clear' && !STATE.selectedDate);
      b.classList.toggle('is-active', on);
    });
    Array.prototype.forEach.call($('global-svc').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-val') === STATE.dayType));
    });
    $('ev-wait-val').textContent = String(STATE.evWait);
    $('ev-wait-slider').value = String(STATE.evWait);
    document.querySelectorAll('.preset-btn').forEach(function (b) {
      b.classList.toggle('is-active', +b.getAttribute('data-ev') === STATE.evWait);
    });
    syncTimeControlsUi();
  }

  function syncTimeControlsUi() {
    Array.prototype.forEach.call($('route-time-mode').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-tmode') === STATE.routeTimeMode));
    });
    var lbl = $('target-time-label');
    var inp = $('target-time-input');
    if (STATE.routeTimeMode === 'arrive') {
      lbl.textContent = STATE.routeDir === 'ret' ? '自宅最寄り駅に何時に着きたい？' : '目的地に何時に着きたい？';
      inp.value = formatTimeInputValue(STATE.arriveTimeMin);
    } else {
      lbl.textContent = STATE.routeDir === 'ret' ? '目的地を何時に出発する？' : '出発駅を何時に出発する？';
      inp.value = formatTimeInputValue(STATE.departTimeMin);
    }
  }

  function syncDefaultHokoArea() {
    var uenoCodes = ['E-09', 'E-10', 'E-08', 'A-18', 'A-17'];
    if (uenoCodes.indexOf(STATE.origin) >= 0) {
      STATE.hokoArea = 'ueno';
      STATE.hokoPresetId = 'un-2';
    } else {
      STATE.hokoArea = 'shinjuku';
      STATE.hokoPresetId = 'sj-1';
    }
    Array.prototype.forEach.call($('hoko-area-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-area') === STATE.hokoArea));
    });
  }

  function populateStationSelects() {
    var lines = STATE.appData.lines;
    var stations = STATE.appData.stations;
    function fill(sel, selectedVal) {
      sel.innerHTML = '';
      lines.forEach(function (ln) {
        var og = document.createElement('optgroup');
        og.label = ln.name + '（' + ln.stations.length + '駅）';
        ln.stations.forEach(function (code) {
          var st = stations[code];
          var opt = document.createElement('option');
          opt.value = code;
          var warnMark = st.bf && st.bf.warnings && st.bf.warnings.length ? ' ⚠' : '';
          opt.textContent = code + ' ' + st.name + '（' + ln.short + '）' + warnMark;
          if (code === selectedVal) opt.selected = true;
          og.appendChild(opt);
        });
        sel.appendChild(og);
      });
    }
    fill($('global-origin'), STATE.origin);
    fill($('route-to-station'), STATE.routeToStation);
    fill($('map-station-select'), STATE.mapStationCode);
  }

  function populateDestSelect() {
    var sel = $('route-dest-select');
    sel.innerHTML = '';
    var groups = [
      { key: 'mall', label: 'フードコート付きモール（12件）' },
      { key: 'public', label: '公共施設・図書館（44件）' },
      { key: 'play', label: '動物園・水族館・科学館・遊び場等（23件）' }
    ];
    groups.forEach(function (g) {
      var og = document.createElement('optgroup');
      og.label = g.label;
      STATE.appData.dests.forEach(function (d) {
        if (d.catGroup !== g.key) return;
        var opt = document.createElement('option');
        opt.value = String(d.id);
        opt.textContent = d.name + '（' + d.stations.join('/') + '）' + (d.badges.longClosed ? '【休館中】' : '');
        if (d.id === STATE.routeDestId) opt.selected = true;
        og.appendChild(opt);
      });
      sel.appendChild(og);
    });
  }

  function recomputeQuickTimes() {
    if (!STATE.ttIndex) return;
    var sched = getActiveSchedule();
    STATE.svc = sched.trainSvc;
    /* 一覧の目安は昼間10時台の乗換エレベーター仮定（2回分）で一括計算 */
    STATE.quickTimes = L.computeAllStationsFrom(STATE.ttIndex, sched.trainSvc, STATE.origin, 10, Math.round(STATE.evWait * 2));
  }

  function quickTimeForDest(d) {
    var sched = getActiveSchedule();
    return L.estimateQuickCardAccess(STATE.appData, STATE.quickTimes, d, STATE.origin, sched.busDayType, STATE.evWait, STATE.selectedDate);
  }

  /* ---------- イベント設定 ---------- */
  function bindStaticEvents() {
    document.querySelectorAll('.step-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchStep(btn.getAttribute('data-step'));
      });
    });

    /* STEP 1 サブタブ */
    document.querySelectorAll('.subtab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchExploreSubtab(btn.getAttribute('data-subtab'));
      });
    });
    $('btn-back-browse').addEventListener('click', function () {
      switchExploreSubtab('browse');
    });
    $('btn-open-compare-top').addEventListener('click', function () {
      switchExploreSubtab('compare');
    });
    $('btn-auto-compare-nearby').addEventListener('click', function () {
      applyNearbyComparePreset();
      switchExploreSubtab('compare');
    });

    /* 共通バー: 出発駅・日付・時刻表種別 */
    $('global-origin').addEventListener('change', function (e) {
      setOriginStation(e.target.value);
    });
    document.querySelectorAll('.chip-mini').forEach(function (b) {
      b.addEventListener('click', function () {
        setOriginStation(b.getAttribute('data-origin'));
      });
    });
    function applyDateSelection(dateStr) {
      STATE.selectedDate = dateStr || '';
      var sched = getActiveSchedule();
      STATE.svc = sched.trainSvc;
      if (sched.hasDate) STATE.dayType = sched.dayType;
      savePrefs();
      syncControlsFromState();
      recomputeQuickTimes();
      renderAll();
    }
    if ($('global-date')) {
      $('global-date').addEventListener('change', function (e) {
        applyDateSelection(e.target.value);
      });
    }
    document.querySelectorAll('.chip-date').forEach(function (b) {
      b.addEventListener('click', function () {
        var pr = b.getAttribute('data-date-preset');
        var todayIso = getTodayIso();
        if (pr === 'today') applyDateSelection(todayIso);
        else if (pr === 'tomorrow') applyDateSelection(addDaysIso(todayIso, 1));
        else if (pr === 'sat') applyDateSelection(nextWeekdayIso(todayIso, 6));
        else if (pr === 'sun') applyDateSelection(nextWeekdayIso(todayIso, 0));
        else applyDateSelection('');
      });
    });
    bindSeg($('global-svc'), 'data-val', function (v) {
      STATE.dayType = v;
      /* 選択中の日付と手動選択した平日/土曜/日曜・休日が矛盾する場合、または年末年始特別日の場合は日付指定を外す */
      if (STATE.selectedDate) {
        var curSched = getActiveSchedule();
        if (curSched.dayType !== v || curSched.busSpecialKind === 'year_end') {
          STATE.selectedDate = '';
        }
      }
      var nextSched = getActiveSchedule();
      STATE.svc = nextSched.trainSvc;
      savePrefs();
      syncControlsFromState();
      recomputeQuickTimes();
      renderAll();
    });
    if ($('radar-view-seg')) {
      bindSeg($('radar-view-seg'), 'data-rview', function (v) {
        STATE.radarViewMode = v;
        renderComparePanel();
      });
    }

    /* STEP 1: カテゴリ・条件・検索・ソート・比較 */
    document.querySelectorAll('.cat-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        STATE.catGroup = b.getAttribute('data-cat');
        document.querySelectorAll('.cat-btn').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('is-active', on);
          x.setAttribute('aria-checked', String(on));
        });
        renderDestGrid();
      });
    });
    document.querySelectorAll('.filter-chip').forEach(function (ch) {
      ch.addEventListener('click', function () {
        var fk = ch.getAttribute('data-filter');
        STATE.filters[fk] = !STATE.filters[fk];
        ch.classList.toggle('is-on', STATE.filters[fk]);
        ch.setAttribute('aria-pressed', String(STATE.filters[fk]));
        renderDestGrid();
      });
    });
    $('explore-search').addEventListener('input', function (e) {
      STATE.query = e.target.value;
      renderDestGrid();
    });
    $('explore-line').addEventListener('change', function (e) {
      STATE.lineFilter = e.target.value;
      renderDestGrid();
    });
    $('explore-sort').addEventListener('change', function (e) {
      STATE.sortBy = e.target.value;
      renderDestGrid();
    });
    $('btn-compare-preset').addEventListener('click', function () {
      applyNearbyComparePreset();
    });
    $('btn-compare-clear').addEventListener('click', function () {
      STATE.compareIds = [];
      STATE.radarHighlightIdx = -1;
      renderComparePanel();
      renderDestGrid();
    });
    $('btn-dock-jump').addEventListener('click', function () {
      switchExploreSubtab('compare');
    });

    /* STEP 2: 移動診断コントロール */
    bindSeg($('route-dir-seg'), 'data-dir', function (v) {
      STATE.routeDir = v;
      STATE.routePlanChoice = 'mid';
      /* 帰りに切り替えたら自動で「出発時刻から調べる(15:00)」へ、行きに戻したら「着きたい時刻から逆算(11:00)」へ */
      STATE.routeTimeMode = (v === 'ret') ? 'depart' : 'arrive';
      syncTimeControlsUi();
      renderRoutePanel();
    });
    bindSeg($('route-target-type'), 'data-type', function (v) {
      STATE.routeTargetType = v;
      STATE.routePlanChoice = 'mid';
      $('route-dest-wrap').hidden = (v !== 'dest');
      $('route-station-wrap').hidden = (v !== 'station');
      renderRoutePanel();
    });
    bindSeg($('route-time-mode'), 'data-tmode', function (v) {
      STATE.routeTimeMode = v;
      STATE.routePlanChoice = 'mid';
      syncTimeControlsUi();
      renderRoutePanel();
    });
    $('route-dest-select').addEventListener('change', function (e) {
      STATE.routeDestId = +e.target.value;
      STATE.routeDestExplicit = true;
      STATE.routePlanChoice = 'mid';
      renderRoutePanel();
    });
    $('route-to-station').addEventListener('change', function (e) {
      STATE.routeToStation = e.target.value;
      STATE.routePlanChoice = 'mid';
      renderRoutePanel();
    });
    function onTimeInputChange(e) {
      var parts = String(e.target.value || '').split(':');
      if (parts.length === 2 && !isNaN(+parts[0]) && !isNaN(+parts[1])) {
        var mins = (+parts[0]) * 60 + (+parts[1]);
        if (STATE.routeTimeMode === 'arrive') {
          if (STATE.arriveTimeMin === mins) return;
          STATE.arriveTimeMin = mins;
        } else {
          if (STATE.departTimeMin === mins) return;
          STATE.departTimeMin = mins;
        }
        renderRoutePanel();
      }
    }
    $('target-time-input').addEventListener('change', onTimeInputChange);
    $('target-time-input').addEventListener('input', onTimeInputChange);

    $('ev-wait-slider').addEventListener('input', function (e) {
      setEvWait(+e.target.value);
    });
    document.querySelectorAll('.preset-btn').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        setEvWait(+b.getAttribute('data-ev'));
      });
    });

    /* STEP 3: 地図コントロール */
    bindSeg($('map-mode-seg'), 'data-mapmode', function (v) {
      setMapMode(v);
    });
    $('map-station-select').addEventListener('change', function (e) {
      STATE.mapStationCode = e.target.value;
      renderMapRouteStationChips();
      renderMapView();
    });
    bindSeg($('hoko-area-seg'), 'data-area', function (v) {
      STATE.hokoArea = v;
      var area = STATE.hokonavi && STATE.hokonavi.areas[v];
      if (area && area.presets.length) STATE.hokoPresetId = area.presets[0].id;
      renderHokoPresets();
      renderMapView();
    });
    ['chk-hoko-net', 'chk-hoko-osm', 'chk-hoko-toilet'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        STATE.showHokoNet = $('chk-hoko-net').checked;
        STATE.showHokoOsm = $('chk-hoko-osm').checked;
        STATE.showHokoToilet = $('chk-hoko-toilet').checked;
        renderMapView();
      });
    });

    /* モーダル */
    $('btn-open-about').addEventListener('click', openAboutModal);
    $('btn-footer-about').addEventListener('click', openAboutModal);
    document.querySelectorAll('[data-close]').forEach(function (el) {
      el.addEventListener('click', function () {
        $(el.getAttribute('data-close')).hidden = true;
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        $('detail-modal').hidden = true;
        $('about-modal').hidden = true;
      }
    });
  }

  function bindSeg(container, attr, onChange) {
    Array.prototype.forEach.call(container.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(container.querySelectorAll('button'), function (x) {
          x.setAttribute('aria-checked', String(x === b));
        });
        onChange(b.getAttribute(attr));
      });
    });
  }

  function setOriginStation(code) {
    if (!STATE.appData || !STATE.appData.stations[code]) return;
    STATE.origin = code;
    STATE.mapStationCode = code;
    $('global-origin').value = code;
    if ($('map-station-select')) $('map-station-select').value = code;
    savePrefs();
    recomputeQuickTimes();
    syncShortcutHighlight();
    syncDefaultHokoArea();
    renderAll();
  }

  function setEvWait(val) {
    STATE.evWait = val;
    $('ev-wait-val').textContent = String(val);
    $('ev-wait-slider').value = String(val);
    document.querySelectorAll('.preset-btn').forEach(function (b) {
      b.classList.toggle('is-active', +b.getAttribute('data-ev') === val);
    });
    savePrefs();
    recomputeQuickTimes();
    if (STATE.step === 'route') renderRoutePanel();
    if (STATE.step === 'explore') {
      renderComparePanel();
      renderDestGrid();
      STATE.exploreDirty = false;
    } else {
      STATE.exploreDirty = true;
    }
  }

  function syncShortcutHighlight() {
    document.querySelectorAll('.chip-mini').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-origin') === STATE.origin);
    });
  }

  function applyNearbyComparePreset() {
    if (!STATE.appData) return;
    STATE.compareIds = L.pickNearbyCompareIds(STATE.appData.dests, STATE.quickTimes, STATE.selectedDate);
    STATE.radarHighlightIdx = -1;
    renderComparePanel();
    renderDestGrid();
  }

  function switchExploreSubtab(subtab) {
    STATE.exploreSubtab = subtab;
    $('subtab-browse').classList.toggle('is-active', subtab === 'browse');
    $('subtab-browse').setAttribute('aria-selected', String(subtab === 'browse'));
    $('subtab-compare').classList.toggle('is-active', subtab === 'compare');
    $('subtab-compare').setAttribute('aria-selected', String(subtab === 'compare'));
    $('explore-browse-view').hidden = (subtab !== 'browse');
    $('explore-compare-view').hidden = (subtab !== 'compare');
    updateCompareDock();
    if (subtab === 'compare') {
      renderComparePanel();
      scrollToElement($('compare-section'));
    } else {
      scrollToElement($('panel-explore'));
    }
  }

  function setMapMode(mode) {
    STATE.mapMode = mode;
    Array.prototype.forEach.call($('map-mode-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-mapmode') === mode));
    });
    $('station-map-controls').hidden = (mode !== 'station');
    $('hoko-controls').hidden = (mode !== 'hokonavi');
    $('overview-controls').hidden = (mode !== 'overview');
    if (mode === 'station') renderMapRouteStationChips();
    if (mode === 'hokonavi') renderHokoPresets();
    renderMapView();
  }

  function switchStep(step) {
    STATE.step = step;
    ['explore', 'route', 'map'].forEach(function (s, idx) {
      var btn = $('tab-' + s);
      var pnl = $('panel-' + s);
      var active = (s === step);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      var curIdx = ['explore', 'route', 'map'].indexOf(step);
      btn.classList.toggle('is-done', idx < curIdx);
      pnl.hidden = !active;
    });
    updateCompareDock();
    if (step === 'route') {
      /* 比較中に選んだ施設があるのに、まだ診断先を明示選択していない場合は比較中の先頭施設を自動セット */
      if (!STATE.routeDestExplicit && STATE.routeTargetType === 'dest' && STATE.compareIds.length > 0) {
        STATE.routeDestId = STATE.compareIds[0];
        if ($('route-dest-select')) $('route-dest-select').value = String(STATE.routeDestId);
      }
      renderRoutePanel();
      scrollToElement($('panel-route'));
    } else if (step === 'map') {
      ensureMapInitialized();
      if (STATE.mapMode === 'station') renderMapRouteStationChips();
      if (STATE.mapMode === 'hokonavi') renderHokoPresets();
      renderMapView();
      setTimeout(function () { if (STATE.map) STATE.map.resize(); }, 60);
      scrollToElement($('panel-map'));
    } else {
      if (STATE.exploreDirty) {
        renderComparePanel();
        renderDestGrid();
        STATE.exploreDirty = false;
      }
      scrollToElement($('panel-explore'));
    }
  }

  function renderAll() {
    if (!STATE.appData) return;
    if (STATE.step === 'explore') {
      renderComparePanel();
      renderDestGrid();
      STATE.exploreDirty = false;
    } else {
      STATE.exploreDirty = true;
    }
    if (STATE.step === 'route') renderRoutePanel();
    if (STATE.step === 'map') {
      renderMapRouteStationChips();
      renderMapView();
    }
  }

  /* 選んだ2〜3件の「ここが違う！」自動要約を生成 */
  function buildCompareDiffSummaryHtml(items) {
    if (!items || items.length < 2) return '';
    var bullets = [];

    /* 1. 選択日の休館・区外不可・2歳以下制限などの重大な違い */
    var closedHits = items.map(function (d) {
      var cs = L.checkDestClosedOnDate(d, STATE.selectedDate);
      return cs.closed ? (d.name + '：' + cs.label) : null;
    }).filter(Boolean);
    if (closedHits.length) {
      bullets.push('<li><strong>休館日の注意：</strong>' + closedHits.map(esc).join(' ／ ') + '</li>');
    }

    var resNg = items.filter(function (d) { return d.badges.residentRestriction === 'ng'; });
    if (resNg.length) {
      bullets.push('<li><strong>区外利用不可あり：</strong>' + resNg.map(function (d) { return esc(d.name) + '（区内在住・在学のみ）'; }).join('、') + '</li>');
    }

    /* 2. 遊び場・対象年齢の違い */
    var playSet = {};
    items.forEach(function (d) { playSet[String(d.radar.play) + ':' + (d.badges.ageRestrictUnder2 ? 'u2' : '') + ':' + (d.badges.reservationMode || '')] = true; });
    if (Object.keys(playSet).length > 1) {
      var pDesc = items.map(function (d) {
        var note = axisScoreText('play', d.radar.play);
        if (d.badges.ageRestrictUnder2) note = '3歳〜向け（2歳以下のみ不可・要予約）';
        else if (d.badges.reservationMode === 'ticket_weekend') note += '（土日祝10時〜整理券）';
        else if (d.badges.freeEntry) note += '（無料）';
        return esc(d.name) + '＝' + esc(note);
      }).join(' ／ ');
      bullets.push('<li><strong>遊び場・入場条件：</strong>' + pDesc + '</li>');
    }

    /* 3. お湯・エレベーター・移動時間の違い */
    var sched = getActiveSchedule();
    var hwSet = {};
    items.forEach(function (d) { hwSet[d.badges.hotWaterMode || 'u'] = true; });
    if (Object.keys(hwSet).length > 1) {
      var hwDesc = items.map(function (d) {
        var m = d.badges.hotWaterMode;
        var lbl = m === 'always' ? 'お湯あり' : (m === 'weekday_only' ? (sched.facilitySvc === 'wd' ? '平日お湯あり（土日祝なし）' : '土日祝お湯なし（平日あり）') : (m === 'none' ? '給湯なし' : '未確認'));
        return esc(d.name) + '＝' + lbl;
      }).join(' ／ ');
      bullets.push('<li><strong>調乳のお湯：</strong>' + hwDesc + '</li>');
    }

    var evSet = {};
    items.forEach(function (d) { evSet[String(d.radar.elevator)] = true; });
    if (Object.keys(evSet).length > 1) {
      var evDesc = items.map(function (d) {
        return esc(d.name) + '＝' + (d.radar.elevator === 0 ? 'なし（階段）' : axisScoreText('elevator', d.radar.elevator));
      }).join(' ／ ');
      bullets.push('<li><strong>館内エレベーター：</strong>' + evDesc + '</li>');
    }

    var timeDesc = items.map(function (d) {
      var qt = quickTimeForDest(d);
      if (!qt) return esc(d.name) + '＝計算外';
      var sfx = qt.tailKind === 'other_transit' ? '＋他社線別'
        : (qt.tailKind === 'toei_bus_missing' ? '＋都バス時刻表未収録'
          : (qt.tailKind === 'walk_unknown' ? '＋徒歩未確認' : ''));
      return esc(d.name) + '＝約' + qt.totalEst + '分' + sfx + '（' + esc(qt.stationName) + '駅・乗換' + qt.totalTransfers + '回）';
    }).join(' ／ ');
    bullets.push('<li><strong>ベビーカー移動目安（駅EV・電車・徒歩/都バス込）：</strong>' + timeDesc + '</li>');

    return '<div class="diff-summary-box"><h3>選んだ' + items.length + '施設のちがい（ひと目まとめ）</h3><ul class="diff-list">' + bullets.join('') + '</ul></div>';
  }

  /* ---------- STEP 1: レーダー比較パネル（PC表＋スマホ縦積みカード） ---------- */
  function renderComparePanel() {
    var items = STATE.compareIds.map(function (id) { return STATE.appData.dests[id]; }).filter(Boolean);
    $('compare-count').textContent = items.length + '/3件';
    var topOpenBtn = $('btn-open-compare-top');
    if (topOpenBtn) {
      topOpenBtn.hidden = items.length === 0;
      topOpenBtn.textContent = '選んだ ' + items.length + '件を比べる →';
    }
    updateCompareDock();

    if ($('compare-diff-summary')) {
      $('compare-diff-summary').innerHTML = buildCompareDiffSummaryHtml(items);
    }

    if (!items.length) {
      $('radar-svg-wrap').innerHTML = L.buildRadarSvg([], { size: 340 });
      $('radar-legend').innerHTML = '<p class="sub-desc">まだ施設が選ばれていません。</p>';
      $('radar-bars-wrap').innerHTML = '';
      $('compare-table-wrap').innerHTML =
        '<div class="compare-empty">' +
        '<strong>「← 施設一覧にもどる」から「＋ 比べる」を押すか、「出発駅に近い3種類をセット」を押してください（最大3件）。</strong><br>' +
        'おむつ替え・授乳・パパ利用可否・屋内遊び・食事・エレベーター・休館日・区外利用条件をまとめて比べられます。' +
        '</div>';
      return;
    }

    if (STATE.radarViewMode === 'side') {
      $('radar-svg-wrap').innerHTML = '<div class="mini-radar-grid">' + items.map(function (d, i) {
        var pal = L.COMPARE_PALETTE[i];
        return '<div class="mini-radar-card" style="border-top-color:' + pal.stroke + '">' +
          '<div class="mini-radar-title">' + esc(d.name) + '</div>' +
          L.buildMiniRadarSvg(d, i) +
        '</div>';
      }).join('') + '</div>';
    } else {
      $('radar-svg-wrap').innerHTML = L.buildRadarSvg(items, { size: 340, highlightIdx: STATE.radarHighlightIdx });
    }

    /* 凡例（押すとその施設だけを強調表示） */
    $('radar-legend').innerHTML = items.map(function (d, i) {
      var pal = L.COMPARE_PALETTE[i];
      var borderStyle = pal.dash ? ('2.5px dashed ' + pal.stroke) : ('3.5px solid ' + pal.stroke);
      var hl = STATE.radarHighlightIdx === i ? ' is-hl' : '';
      return '<div class="legend-item' + hl + '" data-hl-idx="' + i + '" title="押すとこの施設をグラフで強調表示">' +
        '<span class="legend-left">' +
        '<span class="legend-swatch" style="border-top:' + borderStyle + '"></span>' +
        '<span>' + esc(d.name) + '</span>' +
        '</span>' +
        '<button type="button" class="legend-remove" data-rm-compare="' + d.id + '" title="比較から外す" aria-label="' + esc(d.name) + 'を比較から外す">×</button>' +
        '</div>';
    }).join('') + '<small class="sub-desc" style="font-size:0.84rem">※施設名を押すとその1件だけを強調できます。重なって見にくい場合は上の「1件ずつ並べて見る」へ切り替えられます。</small>';

    $('radar-legend').querySelectorAll('[data-hl-idx]').forEach(function (el) {
      el.addEventListener('click', function (ev) {
        if (ev.target && ev.target.hasAttribute('data-rm-compare')) return;
        var idx = +el.getAttribute('data-hl-idx');
        STATE.radarHighlightIdx = (STATE.radarHighlightIdx === idx) ? -1 : idx;
        renderComparePanel();
      });
    });
    $('radar-legend').querySelectorAll('[data-rm-compare]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        STATE.radarHighlightIdx = -1;
        toggleCompare(+btn.getAttribute('data-rm-compare'));
      });
    });

    /* グラフが苦手な人向けの平易な5項目スコア一覧 */
    $('radar-bars-wrap').innerHTML = L.RADAR_AXES.map(function (ax) {
      return '<div class="rbar-axis">' +
        '<div class="rbar-axis-title">' + esc(ax.label) + '</div>' +
        items.map(function (d, i) {
          var v = d.radar[ax.key];
          var pal = L.COMPARE_PALETTE[i];
          return '<div class="rbar-item">' +
            '<span class="col-stripe" style="background:' + pal.stroke + ';margin:0"></span>' +
            '<span>' + esc(d.name) + '</span>' +
            '<span class="rbar-dots" style="color:' + (v == null ? '#627D98' : pal.stroke) + '">' + scoreDots(v) + ' <small>' + esc(axisScoreText(ax.key, v, d)) + '</small></span>' +
          '</div>';
        }).join('') +
      '</div>';
    }).join('');

    var originName = STATE.appData.stations[STATE.origin] ? STATE.appData.stations[STATE.origin].name : STATE.origin;

    var rows = [
      { label: '休館・利用条件の重要注意', render: function (d) {
        var cs = L.checkDestClosedOnDate(d, STATE.selectedDate);
        var tags = [];
        if (cs.closed) tags.push('<span class="tag tag-danger">⚠ ' + esc(cs.label) + '</span>');
        var rrTag = residentBadgeHtml(d);
        if (rrTag) tags.push(rrTag);
        if (d.badges.ageRestrictUnder2) tags.push('<span class="tag tag-danger">⚠ 遊び場は2歳以下のみ入場不可</span>');
        var resTag = reservationBadgeHtml(d);
        if (resTag) tags.push(resTag);
        if (d.badges.strollerFold) tags.push('<span class="tag tag-warn">ベビーカー畳み・預けあり（抱っこ紐推奨）</span>');
        if (d.badges.reentryLimit) tags.push('<span class="tag tag-warn">再入館条件あり</span>');
        var closedTxt = d.details['休館改装'] ? d.details['休館改装'].v : '確認できない';
        return (tags.length ? '<div class="badge-row" style="margin-bottom:4px">' + tags.join('') + '</div>' : '') +
          '<div><strong>休館:</strong> ' + formatDetailVal(closedTxt) + '</div>';
      } },
      { label: '種類', render: function (d) { return '<span class="cat-tag ' + d.catGroup + '">' + esc(d.cat) + '</span>'; } },
      { label: '最寄り駅とベビーカー移動目安', render: function (d) {
        var qt = quickTimeForDest(d);
        var tail = qt && qt.tailKind === 'toei_bus'
          ? ('＋都バス約' + qt.tailMin + '分')
          : (qt && qt.tailKind === 'toei_bus_missing'
            ? '＋都バス（この日は元データ未収録・時間未加算）'
            : (d.needsOtherTransit ? '＋他社線乗換（時間未加算）'
              : (qt && qt.tailKind === 'walk' ? (d.walkAdjacent ? '＋駅直結/隣接' : '＋ベビーカー徒歩約' + qt.tailMin + '分') : '＋徒歩（時間未確認）')));
        var stBadges = d.stations.map(function (sc) {
          return lineBadge(sc, sc + ' ' + STATE.appData.stations[sc].name + (qt && sc === qt.station && d.stations.length > 1 ? '（推奨）' : ''));
        }).join(' ');
        return stBadges + (qt ? '<br><strong>' + esc(originName) + 'から約' + qt.totalEst + '分' + (qt.incomplete ? '〜' : '') + '</strong>' +
          '<br><small>内訳目安：都営電車' + qt.trainMin + '分＋駅EV' + qt.evMin + '分' + esc(tail) + ' ／ 乗換' + qt.totalTransfers + '回' + (qt.busTransfers ? '（都バス含む）' : '') + '</small>' : '');
      } },
      { label: 'おむつ替え', render: function (d) {
        var txt = d.details['おむつ替え'] ? d.details['おむつ替え'].v : '確認できない';
        var b = d.badges.maleDiaperOk ? '<div><span class="tag tag-info">男性・多機能トイレ等に記載あり</span></div>' : '';
        return b + formatDetailVal(txt, 'おむつ替え');
      } },
      { label: '授乳・パパ利用可否・お湯', render: function (d) {
        var txt = d.details['授乳'] ? d.details['授乳'].v : '確認できない';
        var tags = [];
        var maTag = maleAccessBadgeHtml(d);
        if (maTag) tags.push(maTag);
        else tags.push('<span class="tag tag-muted">パパが授乳室に入れるかは未確認</span>');
        var hwTag = hotWaterBadgeHtml(d, getActiveSchedule().facilitySvc);
        if (hwTag) tags.push(hwTag);
        return '<div class="badge-row" style="margin-bottom:4px">' + tags.join('') + '</div>' + formatDetailVal(txt, '授乳');
      } },
      { label: '屋内遊び・対象年齢', render: function (d) {
        var play = d.details['屋内遊び'] ? d.details['屋内遊び'].v : '確認できない';
        var age = d.details['年齢'] ? d.details['年齢'].v : '';
        return (d.badges.infantArea ? '<div><span class="tag tag-ok">乳幼児（0歳〜未就学）向けあり</span></div>' : '') +
          formatDetailVal(play, '屋内遊び') +
          (age && age !== '確認できない' ? '<div style="margin-top:4px;font-size:0.86rem;color:#486581"><strong>対象年齢:</strong> ' + esc(age) + '</div>' : '');
      } },
      { label: 'フードコート・食事', render: function (d) {
        var fc = d.details['フードコート'] ? d.details['フードコート'].v : '確認できない';
        var din = d.details['食事'] ? d.details['食事'].v : '確認できない';
        var out = '';
        if (fc !== '確認できない') out += '<div><span class="tag tag-fc">フードコート</span> ' + esc(fc) + '</div>';
        out += '<div style="margin-top:3px"><strong>食事:</strong> ' + formatDetailVal(din, '食事') + '</div>';
        return out;
      } },
      { label: '館内エレベーター', render: function (d) {
        var txt = d.details['エレベーター'] ? d.details['エレベーター'].v : '確認できない';
        return formatDetailVal(txt, 'エレベーター');
      } },
      { label: '利用条件・料金・予約', render: function (d) {
        var cond = d.details['利用条件'] ? d.details['利用条件'].v : '確認できない';
        var fee = d.details['料金'] ? d.details['料金'].v : '確認できない';
        var res = d.details['予約'] ? d.details['予約'].v : '確認できない';
        return '<div><strong>料金:</strong> ' + formatDetailVal(fee) + '</div>' +
          '<div><strong>予約:</strong> ' + formatDetailVal(res) + '</div>' +
          '<div><strong>利用条件:</strong> ' + formatDetailVal(cond, '利用条件') + '</div>';
      } },
      { label: 'この施設へ行く', render: function (d) {
        return '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-primary btn-sm" data-go-route="' + d.id + '">移動時間と駅を診断 →</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-open-detail="' + d.id + '">出典・詳細</button>' +
        '</div>';
      } }
    ];

    /* PC向け横並び表 */
    var desktopHtml = '<div class="compare-table-wrap compare-table-desktop"><table class="compare-table"><thead><tr><th>比較項目</th>' +
      items.map(function (d, i) {
        return '<th><span class="col-stripe" style="background:' + L.COMPARE_PALETTE[i].stroke + '"></span>' + esc(d.name) + '</th>';
      }).join('') + '</tr></thead><tbody>';
    rows.forEach(function (r) {
      desktopHtml += '<tr><th>' + esc(r.label) + '</th>' + items.map(function (d) {
        return '<td>' + r.render(d) + '</td>';
      }).join('') + '</tr>';
    });
    desktopHtml += '</tbody></table></div>';

    /* スマホ向け縦積み項目別カード（横スクロール不要で3件ぜんぶ読める！） */
    var mobileHtml = '<div class="compare-stacked">' + rows.map(function (r) {
      return '<div class="cmp-topic-card">' +
        '<h3 class="cmp-topic-title">' + esc(r.label) + '</h3>' +
        '<div class="cmp-topic-list">' +
          items.map(function (d, i) {
            var pal = L.COMPARE_PALETTE[i];
            return '<div class="cmp-topic-entry" style="border-left-color:' + pal.stroke + '">' +
              '<div class="cmp-entry-name">' + esc(d.name) + '</div>' +
              '<div>' + r.render(d) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</div>';
    }).join('') + '</div>';

    $('compare-table-wrap').innerHTML = desktopHtml + mobileHtml;

    $('compare-table-wrap').querySelectorAll('[data-go-route]').forEach(function (b) {
      b.addEventListener('click', function () { goToRouteForDest(+b.getAttribute('data-go-route')); });
    });
    $('compare-table-wrap').querySelectorAll('[data-open-detail]').forEach(function (b) {
      b.addEventListener('click', function () { openDestDetailModal(+b.getAttribute('data-open-detail')); });
    });
  }

  function toggleCompare(destId) {
    var idx = STATE.compareIds.indexOf(destId);
    if (idx >= 0) {
      STATE.compareIds.splice(idx, 1);
    } else {
      if (STATE.compareIds.length >= 3) STATE.compareIds.shift();
      STATE.compareIds.push(destId);
    }
    renderComparePanel();
    renderDestGrid();
  }

  function updateCompareDock() {
    var dock = $('compare-dock');
    var show = STATE.step === 'explore' && STATE.exploreSubtab === 'browse' && STATE.compareIds.length > 0;
    dock.hidden = !show;
    if (!show) return;
    var items = STATE.compareIds.map(function (id) { return STATE.appData.dests[id]; }).filter(Boolean);
    $('dock-items').innerHTML = '<strong>比較中 (' + items.length + '/3):</strong> ' +
      items.map(function (d, i) {
        return '<span class="dock-pill"><span class="col-stripe" style="background:' + L.COMPARE_PALETTE[i].stroke + '"></span>' + esc(d.name) + '</span>';
      }).join('');
    $('btn-dock-jump').textContent = '選んだ ' + items.length + '件をレーダーで比べる →';
  }

  /* ---------- STEP 1: 施設カード一覧 ---------- */
  function renderDestGrid() {
    var sched = getActiveSchedule();
    var list = L.filterDestinations(STATE.appData.dests, {
      catGroup: STATE.catGroup,
      hideClosed: STATE.filters.hideClosed,
      hideClosedOnDate: STATE.filters.hideClosedOnDate,
      selectedDate: STATE.selectedDate,
      excludeResidentNg: STATE.filters.excludeResidentNg,
      foodCourt: STATE.filters.foodCourt,
      indoorPlay: STATE.filters.indoorPlay,
      infantArea: STATE.filters.infantArea,
      diaper: STATE.filters.diaper,
      nursing: STATE.filters.nursing,
      hotWater: STATE.filters.hotWater,
      maleOk: STATE.filters.maleOk,
      toeiDirect: STATE.filters.toeiDirect,
      svc: sched.trainSvc,
      facilitySvc: sched.facilitySvc,
      line: STATE.lineFilter,
      query: STATE.query
    });

    list = list.slice().sort(function (a, b) {
      if (STATE.sortBy === 'time') {
        var qa = quickTimeForDest(a), qb = quickTimeForDest(b);
        return (qa ? qa.totalEst : 999) - (qb ? qb.totalEst : 999) || a.id - b.id;
      }
      if (STATE.sortBy === 'transfers') {
        var ta = quickTimeForDest(a), tb = quickTimeForDest(b);
        return (ta ? ta.totalTransfers : 9) - (tb ? tb.totalTransfers : 9) || ((ta ? ta.totalEst : 999) - (tb ? tb.totalEst : 999));
      }
      if (STATE.sortBy === 'known') {
        var ka = L.RADAR_AXES.filter(function (ax) { return a.radar[ax.key] != null; }).length;
        var kb = L.RADAR_AXES.filter(function (ax) { return b.radar[ax.key] != null; }).length;
        return kb - ka || a.id - b.id;
      }
      return a.name.localeCompare(b.name, 'ja');
    });

    $('explore-count').textContent = list.length + '件表示中（全' + STATE.appData.dests.length + '件）';
    $('subtab-browse-count').textContent = String(list.length);

    /* パパ利用可フィルタONで極端に少ないときの親切ガイダンス（無い事実は作らず正直に案内） */
    var hintBar = $('filter-hint-bar');
    if (hintBar) {
      if (STATE.filters.maleOk && list.length <= 2) {
        hintBar.hidden = false;
        hintBar.innerHTML = '<strong>ℹ 候補が少ない理由：</strong>公式ページに「パパ（男性）が授乳室に入れるか」の記載が無い施設（未確認）が多いため、条件に合う施設が少なくなっています。未確認の施設も含めて探す場合は、条件を外してください。 ' +
          '<button type="button" class="btn btn-outline btn-sm" id="btn-clear-male-filter" style="margin-left:8px">「パパ利用可」を外して探す</button>';
        var btnClr = $('btn-clear-male-filter');
        if (btnClr) {
          btnClr.addEventListener('click', function () {
            STATE.filters.maleOk = false;
            var ch = document.querySelector('.filter-chip[data-filter="maleOk"]');
            if (ch) { ch.classList.remove('is-on'); ch.setAttribute('aria-pressed', 'false'); }
            renderDestGrid();
          });
        }
      } else {
        hintBar.hidden = true;
      }
    }

    if (!list.length) {
      var activeFilterLabels = [];
      var filterNames = {
        hideClosedOnDate: '選択日の休館を除く',
        excludeResidentNg: '区外不可を除く',
        foodCourt: 'フードコートあり',
        indoorPlay: '屋内遊びあり',
        infantArea: '乳幼児向けあり',
        diaper: 'おむつ替え確認済',
        nursing: '授乳室あり',
        hotWater: '調乳のお湯あり',
        maleOk: 'パパ利用可（公式確認済）',
        toeiDirect: '都営線のみ'
      };
      Object.keys(filterNames).forEach(function (k) {
        if (STATE.filters[k]) activeFilterLabels.push(filterNames[k]);
      });
      if (STATE.lineFilter !== 'all') activeFilterLabels.push('路線しぼり込み');
      if (STATE.query && STATE.query.trim()) activeFilterLabels.push('検索「' + STATE.query.trim() + '」');

      $('dest-grid').innerHTML = '<div class="card">' +
        '<p style="margin:0 0 8px"><strong>条件に合う施設がありませんでした。</strong></p>' +
        (activeFilterLabels.length
          ? '<p class="sub-desc" style="margin:0 0 10px">現在オンになっている条件：<strong>' + esc(activeFilterLabels.join(' ／ ')) + '</strong>（カテゴリを切り替えても、前に選んだ条件が残っています）</p>' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-reset-active-filters">条件チップをすべて外して表示する</button>'
          : '<p class="sub-desc" style="margin:0">別のカテゴリや検索語をお試しください。</p>') +
      '</div>';
      var btnRst = $('btn-reset-active-filters');
      if (btnRst) {
        btnRst.addEventListener('click', function () {
          Object.keys(filterNames).forEach(function (k) { STATE.filters[k] = false; });
          STATE.lineFilter = 'all';
          STATE.query = '';
          $('explore-line').value = 'all';
          $('explore-search').value = '';
          document.querySelectorAll('.filter-chip').forEach(function (ch) {
            var fk = ch.getAttribute('data-filter');
            if (fk !== 'hideClosed') {
              ch.classList.remove('is-on');
              ch.setAttribute('aria-pressed', 'false');
            }
          });
          renderDestGrid();
        });
      }
      return;
    }

    var originName = STATE.appData.stations[STATE.origin] ? STATE.appData.stations[STATE.origin].name : STATE.origin;

    $('dest-grid').innerHTML = list.map(function (d) {
      var isCmp = STATE.compareIds.indexOf(d.id) >= 0;
      var qt = quickTimeForDest(d);
      var mainStCode = (qt && qt.station) || d.stations[0];
      var mainSt = STATE.appData.stations[mainStCode];
      var closedCheck = L.checkDestClosedOnDate(d, STATE.selectedDate);
      var accessLabel = '';
      if (qt) {
        var tailNote = qt.tailKind === 'toei_bus'
          ? ('都バス約' + qt.tailMin + '分')
          : (qt.tailKind === 'toei_bus_missing'
            ? '都バス（この日は元データ未収録・時間未加算）'
            : (qt.tailKind === 'other_transit' ? '他社線乗換（時間未加算）'
              : (qt.tailKind === 'walk' ? (d.walkAdjacent ? '駅直結/隣接' : 'ベビーカー徒歩約' + qt.tailMin + '分') : '徒歩（時間未確認）')));
        var totalStr = 'ベビーカー目安 約' + qt.totalEst + '分' + (qt.incomplete ? '＋' : '');
        var xferStr = qt.busTransfers ? ('乗換' + qt.totalTransfers + '回・都バス込') : ('乗換' + qt.totalTransfers + '回');
        accessLabel = esc(originName) + 'から <strong>' + totalStr + '</strong>（電車' + qt.trainMin + '分＋駅EV' + qt.evMin + '分＋' + esc(tailNote) + ' ／ ' + xferStr + '）';
      }

      var miniAxesHtml = L.RADAR_AXES.map(function (ax) {
        var v = d.radar[ax.key];
        var cls = v == null ? 'lv-null' : ('lv-' + v);
        return '<div class="mini-ax ' + cls + '"><span>' + esc(ax.short) + '</span><strong>' + esc(axisScoreText(ax.key, v, d)) + '</strong></div>';
      }).join('');

      var badgesHtml = '';
      if (d.badges.longClosed) badgesHtml += '<span class="tag tag-danger">⚠ 2027/4/22まで全館休館</span>';
      badgesHtml += residentBadgeHtml(d);
      if (d.badges.ageRestrictUnder2) badgesHtml += '<span class="tag tag-danger">⚠ 遊び場は2歳以下のみ入場不可</span>';
      badgesHtml += reservationBadgeHtml(d);
      if (d.badges.foodCourt) badgesHtml += '<span class="tag tag-fc">フードコートあり</span>';
      else if (d.badges.diningCardNote) badgesHtml += '<span class="tag tag-warn">' + esc(d.badges.diningCardNote) + '</span>';
      if (d.badges.infantArea) badgesHtml += '<span class="tag tag-ok">乳幼児向けスペースあり</span>';
      else if (d.badges.indoorPlay) badgesHtml += '<span class="tag tag-ok">屋内遊びあり</span>';
      badgesHtml += maleAccessBadgeHtml(d);
      badgesHtml += hotWaterBadgeHtml(d, sched.facilitySvc);
      if (d.badges.strollerFold) badgesHtml += '<span class="tag tag-warn">ベビーカー畳み・預けあり</span>';
      if (d.badges.hasVerifiedExit) badgesHtml += '<span class="tag tag-real">公式出口案内あり</span>';
      if (d.toeiBus && d.toeiBus.length) badgesHtml += '<span class="tag tag-real">都バス時刻表対応</span>';
      if (d.needsOtherTransit) badgesHtml += '<span class="tag tag-warn">他社線乗換あり</span>';

      /* 休館日・選択日判定ストリップをカード内に常時表示 */
      var closedStripHtml = '';
      if (closedCheck.closed) {
        closedStripHtml = '<div class="card-closed-line is-closed-hit">⚠ ' + esc(closedCheck.label) + '</div>';
      } else if (d.closedInfo && d.closedInfo.text) {
        closedStripHtml = '<div class="card-closed-line"><strong>休館日:</strong> ' + esc(d.closedInfo.text) + '</div>';
      }

      var stationBadgeLabel = mainStCode + ' ' + (mainSt ? mainSt.name : '') + (d.stations.length > 1 ? ' 他' + (d.stations.length - 1) + '駅' : '');

      return '<article class="dest-card' + (isCmp ? ' is-compared' : '') + ((d.badges.longClosed || closedCheck.closed || d.badges.residentRestriction === 'ng') ? ' is-closed' : '') + '">' +
        '<div class="dest-top">' +
          '<span class="cat-tag ' + d.catGroup + '">' + esc(d.cat) + '</span>' +
          lineBadge(mainStCode, stationBadgeLabel) +
        '</div>' +
        '<div>' +
          '<h3 class="dest-title">' + esc(d.name) + '</h3>' +
          '<p class="dest-addr">' + esc(d.addr) + '</p>' +
        '</div>' +
        '<div class="access-strip">' +
          '<span class="access-time">' + accessLabel + '</span>' +
        '</div>' +
        closedStripHtml +
        '<div class="mini-axes" aria-label="5項目設備確認状況">' + miniAxesHtml + '</div>' +
        (badgesHtml ? '<div class="badge-row">' + badgesHtml + '</div>' : '') +
        '<div class="dest-actions">' +
          '<button type="button" class="btn btn-sm ' + (isCmp ? 'btn-ok' : 'btn-outline') + '" data-toggle-cmp="' + d.id + '">' +
            (isCmp ? '✓ 比較中（外す）' : '＋ 比べる') +
          '</button>' +
          '<button type="button" class="btn btn-sm btn-primary" data-go-route="' + d.id + '">移動時間を診断 →</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" data-open-detail="' + d.id + '">詳細・出典</button>' +
        '</div>' +
      '</article>';
    }).join('');

    $('dest-grid').querySelectorAll('[data-toggle-cmp]').forEach(function (b) {
      b.addEventListener('click', function () { toggleCompare(+b.getAttribute('data-toggle-cmp')); });
    });
    $('dest-grid').querySelectorAll('[data-go-route]').forEach(function (b) {
      b.addEventListener('click', function () { goToRouteForDest(+b.getAttribute('data-go-route')); });
    });
    $('dest-grid').querySelectorAll('[data-open-detail]').forEach(function (b) {
      b.addEventListener('click', function () { openDestDetailModal(+b.getAttribute('data-open-detail')); });
    });
  }

  function goToRouteForDest(destId) {
    STATE.routeTargetType = 'dest';
    STATE.routeDestId = destId;
    STATE.routeDestExplicit = true;
    STATE.routeDir = 'out';
    STATE.routeTimeMode = 'arrive';
    STATE.routePlanChoice = 'mid';
    $('route-dest-select').value = String(destId);
    $('route-dest-wrap').hidden = false;
    $('route-station-wrap').hidden = true;
    Array.prototype.forEach.call($('route-target-type').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-type') === 'dest'));
    });
    Array.prototype.forEach.call($('route-dir-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-dir') === 'out'));
    });
    syncTimeControlsUi();
    switchStep('route');
  }

  function getHokoPresetForDest(dest) {
    if (!dest) return 'un-1';
    if (dest.name.indexOf('上野動物園') >= 0) return 'un-1';
    if (dest.name.indexOf('国立科学博物館') >= 0) return 'un-2';
    if (dest.name.indexOf('東京国立博物館') >= 0) return 'un-5';
    return 'un-1';
  }

  /* STEP 2 上部の「現在の出発駅・日付」同期バー＆「比較中施設クイック切替」バーを描画 */
  function renderRouteTopContextBars() {
    var origBar = $('route-origin-summary');
    if (origBar && STATE.appData) {
      var sched = getActiveSchedule();
      var st = STATE.appData.stations[STATE.origin];
      var lines = STATE.appData.lines;
      var optGroupsHtml = lines.map(function (ln) {
        var opts = ln.stations.map(function (code) {
          var s = STATE.appData.stations[code];
          var warn = (s.bf && s.bf.warnings && s.bf.warnings.length) ? ' ⚠' : '';
          return '<option value="' + esc(code) + '"' + (code === STATE.origin ? ' selected' : '') + '>' +
            esc(code + ' ' + s.name + warn) + '</option>';
        }).join('');
        return '<optgroup label="' + esc(ln.name) + '">' + opts + '</optgroup>';
      }).join('');
      var roleLbl = STATE.routeDir === 'ret' ? '帰る駅（自宅最寄り）' : '出発駅';
      origBar.innerHTML =
        '<div class="route-origin-summary-main">' +
          '<div class="route-origin-inline-sel">' +
            '<label for="route-origin-inline" style="font-weight:800;color:#0B4F78">' + esc(roleLbl) + '：</label>' +
            '<select id="route-origin-inline" aria-label="' + esc(roleLbl) + '">' + optGroupsHtml + '</select>' +
          '</div>' +
          '<div><strong>お出かけの日：</strong><span class="date-status-badge">' + esc(sched.badgeText) + '</span></div>' +
        '</div>' +
        '<div style="font-size:0.82rem;color:#486581">※ページ上部の設定と連動しています（' + esc(st ? (st.code + ' ' + st.name) : STATE.origin) + '）</div>';
      var inlineSel = $('route-origin-inline');
      if (inlineSel) {
        inlineSel.addEventListener('change', function (e) {
          setOriginStation(e.target.value);
        });
      }
    }

    var cmpBar = $('route-compare-quick-bar');
    if (cmpBar && STATE.appData) {
      if (STATE.routeTargetType === 'dest' && STATE.compareIds.length > 0) {
        cmpBar.hidden = false;
        cmpBar.innerHTML = '<strong style="color:#713F12">比較中の施設から切替：</strong>' +
          STATE.compareIds.map(function (id) {
            var d = STATE.appData.dests[id];
            if (!d) return '';
            var on = id === STATE.routeDestId ? ' is-active' : '';
            return '<button type="button" class="chip-mini' + on + '" data-quick-dest="' + id + '">' + esc(d.name) + '</button>';
          }).join('');
        cmpBar.querySelectorAll('[data-quick-dest]').forEach(function (b) {
          b.addEventListener('click', function () {
            var did = +b.getAttribute('data-quick-dest');
            STATE.routeDestId = did;
            STATE.routeDestExplicit = true;
            STATE.routePlanChoice = 'mid';
            if ($('route-dest-select')) $('route-dest-select').value = String(did);
            renderRoutePanel();
          });
        });
      } else {
        cmpBar.hidden = true;
      }
    }
  }

  /* 施設の公式案内出口と駅のエレベーター出口が異なる場合の注意ボックス */
  function renderExitEvGapHtml(dest, code, activeDirKey) {
    if (!dest || !dest.exitEvGaps || !dest.exitEvGaps[code]) return '';
    var gap = dest.exitEvGaps[code];
    var st = STATE.appData && STATE.appData.stations[code];
    var stName = st ? st.name : code;
    var walkPart = gap.walkMin != null ? ('徒歩' + gap.walkMin + '分') : '徒歩ルート';
    var evExits = gap.evExits;
    var dirSpecific = false;
    var mp = st && st.evGuide && st.evGuide.memoProfile;
    if (activeDirKey && mp && mp.mode === 'by_dir' && mp.dirs && mp.dirs[activeDirKey] && mp.dirs[activeDirKey].exits && mp.dirs[activeDirKey].exits.length) {
      evExits = mp.dirs[activeDirKey].exits;
      dirSpecific = true;
    }
    var evExStr = evExits.join('・');
    return '<div class="exit-gap-box">' +
      '<strong>⚠ 出口の違いに注意：</strong>施設の公式案内は <strong>' + esc(gap.officialExits.join('・')) + '出口</strong> からの' + esc(walkPart) + 'ですが、' +
      esc(stName) + '駅' + (dirSpecific ? '（今回の方面）' : '') + 'のエレベーター出口は <strong>' + esc(evExStr) + '</strong> です。' +
      esc(evExStr) + '出口と ' + esc(gap.officialExits.join('・')) + '出口（または施設）の間の歩く時間・道順はデータに無いため、実際の徒歩時間が変わる可能性があります。' +
    '</div>';
  }

  /* 選んだ道順と、大人1人の最短・ほかのEV完結ルート候補との比較カード */
  function renderRouteComparisonCard(res) {
    var cmp = res && res.routeComparison;
    if (!cmp) return '';
    var rows = [];
    rows.push(
      '<tr class="is-chosen">' +
        '<td><span class="tag tag-ok">選択中</span><br>ベビーカー優先</td>' +
        '<td><strong>' + esc(cmp.chosen.viaLabel) + '</strong><br><small>' + esc(cmp.chosen.depStr) + '発 → ' + esc(cmp.chosen.arrStr) + '着</small></td>' +
        '<td>乗換 ' + cmp.chosen.transfers + '回<br><small>EV計 ' + cmp.chosen.totalEvUses + '回' + (cmp.chosen.hasGround ? '・地上移動あり' : '・地下移動') + '</small></td>' +
        '<td><strong>約 ' + cmp.chosen.totalStrollerMin + '分</strong><br><small>（地下鉄 ' + cmp.chosen.subwayMin + '分）</small></td>' +
        '<td>エレベーターだけで乗り換えできることが確認できたルートの中で、最も早く着く試算</td>' +
      '</tr>'
    );

    var adultReason = '階段・エスカレーター想定の最短経路';
    if (res.routeDiffReason === 'avoided_unconfirmed_ev') {
      adultReason = '東日本橋〜馬喰横山（浅草線 西馬込方面）はエレベーターのみの経路が確認できない（階段昇降機の案内あり）ため回避';
    } else if (res.routeDiffReason === 'avoided_no_platform_ev') {
      adultReason = 'ホームへのエレベーターが無い駅での乗り換えを含むため回避';
    } else if (res.routeDiffReason === 'fewer_transfers') {
      adultReason = '乗換回数が多いため、ベビーカーでは乗換の少ないルートを優先';
    } else {
      adultReason = '乗換のエレベーター回数・待ち時間を含めると、選択中ルートの方が移動しやすい試算';
    }
    rows.push(
      '<tr>' +
        '<td><span class="tag tag-muted">参考</span><br>大人1人の最短</td>' +
        '<td>' + esc(cmp.adult.viaLabel) + '<br><small>' + esc(cmp.adult.depStr) + '発 → ' + esc(cmp.adult.arrStr) + '着</small></td>' +
        '<td>乗換 ' + cmp.adult.transfers + '回<br><small>階段・エスカレーター</small></td>' +
        '<td>大人 約' + cmp.adult.adultTotal + '分<br><small>（地下鉄 ' + cmp.adult.subwayMin + '分）</small></td>' +
        '<td>' + esc(adultReason) + '</td>' +
      '</tr>'
    );

    (cmp.otherEvRoutes || []).forEach(function (alt) {
      var diffM = alt.totalStrollerMin - cmp.chosen.totalStrollerMin;
      var noteParts = [];
      if (diffM > 0) noteParts.push('選択中ルートより約' + diffM + '分長い試算');
      else if (diffM === 0) noteParts.push('ほぼ同じ所要時間の別候補');
      else noteParts.push('時間帯によりほぼ同等の別候補');
      if (alt.hasGround) noteParts.push('地上移動あり');
      if (alt.viaLabel.indexOf('汐留') >= 0) noteParts.push('地下通路途中の段差未確認');
      rows.push(
        '<tr>' +
          '<td><span class="tag tag-info">他候補</span><br>別のEV完結ルート</td>' +
          '<td>' + esc(alt.viaLabel) + '<br><small>' + esc(alt.depStr) + '発 → ' + esc(alt.arrStr) + '着</small></td>' +
          '<td>乗換 ' + alt.transfers + '回<br><small>EV計 ' + alt.totalEvUses + '回' + (alt.hasGround ? '・地上移動あり' : '・地下移動') + '</small></td>' +
          '<td>約 ' + alt.totalStrollerMin + '分<br><small>（地下鉄 ' + alt.subwayMin + '分）</small></td>' +
          '<td>' + esc(noteParts.join('／')) + '</td>' +
        '</tr>'
      );
    });

    return '<div class="card route-comp-card">' +
      '<h3 style="margin:0 0 4px;font-size:1rem;color:#0B4F78">この道順を選んだ理由（ほかの道順との比較）</h3>' +
      '<p class="sub-desc" style="margin:0">同じ時間帯の都営公式時刻表＋エレベーター仮定（' + res.evWaitPerUse + '分/回）で、大人1人の最短ルートや他のエレベーター完結ルートと比べた結果です。</p>' +
      '<div class="route-comp-table-wrap">' +
        '<table class="route-comp-table">' +
          '<thead><tr><th>区分</th><th>経由・便の目安</th><th>乗換・EV</th><th>所要目安</th><th>特徴・選ばなかった理由</th></tr></thead>' +
          '<tbody>' + rows.join('') + '</tbody>' +
        '</table>' +
      '</div>' +
    '</div>';
  }

  /* 当日もちあるきメモ（スマホ1画面で読めてコピーできる短いまとめ）を生成 */
  function renderDayMemoCard(res, dest, activeTrip, activeMeta, useSafePlan) {
    var stations = STATE.appData.stations;
    var sch = res.schedule;
    var lm = res.breakdown.lastMile;
    var stFrom = stations[res.fromCode];
    var stTo = stations[activeTrip.to || res.toCode];
    var planLbl = sch.mode === 'arrive'
      ? (useSafePlan ? '余裕プラン' : '基本プラン')
      : '出発時刻からの試算';

    var startTimeLine = '';
    if (sch.mode === 'arrive') {
      var stStr = useSafePlan ? sch.safeStartStr : sch.midStartStr;
      var depStr = useSafePlan ? sch.safeTrainDepStr : sch.midTrainDepStr;
      var arrStr = useSafePlan ? sch.estArrivalSafeStr : sch.estArrivalMidStr;
      startTimeLine = (res.isReturn ? '目的地を ' : (stFrom.name + '駅に ')) + stStr + '着（※家〜駅は別） → ' +
        stFrom.name + ' ' + depStr + '発 → 到着目安 ' + arrStr + '頃';
    } else {
      startTimeLine = sch.departTime + '出発 → ' + stFrom.name + ' ' + sch.trainDepStr + '発 → 到着目安 ' + sch.arrMidStr + '頃';
    }

    var legs = activeTrip.legs || [];
    var rideLegs = legs.filter(function (lg) { return lg.type === 'ride'; });
    var firstRide = rideLegs.length ? rideLegs[0] : null;
    var lastRide = rideLegs.length ? rideLegs[rideLegs.length - 1] : null;

    var rideLines = [];
    var evSteps = [];
    var checkItems = [];
    var resolvedExitsByCode = {};
    var resolvedDirUnconfByCode = {};

    var boardMemo = L.resolveStationEvForMemo(stations[res.fromCode], 'board', firstRide);
    if (boardMemo) {
      evSteps.push(boardMemo.lineText);
      if (boardMemo.exits && boardMemo.exits.length) resolvedExitsByCode[res.fromCode] = boardMemo.exits;
      if (boardMemo.dirUnconfirmed && boardMemo.unconfirmedReason) {
        resolvedDirUnconfByCode[res.fromCode] = boardMemo.unconfirmedReason;
      }
    }

    legs.forEach(function (lg, idx) {
      if (lg.type === 'ride') {
        var ln = LINE_NAME[lg.line] || lg.line;
        var skipTxt = lg.skippedStops > 0 ? '・途中' + lg.skippedStops + '駅通過' : '';
        rideLines.push('都営' + ln + (lg.headsign ? '（' + lg.headsign + '行）' : '') + ' ' +
          stations[lg.from].name + ' ' + L.formatMin(lg.dep) + '発 → ' +
          stations[lg.to].name + ' ' + L.formatMin(lg.arr) + '着（' + (lg.arr - lg.dep) + '分' + skipTxt + '）');
      } else if (lg.type === 'transfer') {
        var nextRide = (idx + 1 < legs.length && legs[idx + 1].type === 'ride') ? legs[idx + 1] : null;
        var xferLine = L.resolveTransferForMemo(lg, stations, nextRide);
        if (xferLine) evSteps.push(xferLine);
      }
    });

    var endCode = activeTrip.to || res.toCode;
    if (endCode !== res.fromCode) {
      var alightMemo = L.resolveStationEvForMemo(stations[endCode], 'alight', lastRide);
      if (alightMemo) {
        evSteps.push(alightMemo.lineText);
        if (alightMemo.exits && alightMemo.exits.length) resolvedExitsByCode[endCode] = alightMemo.exits;
        if (alightMemo.dirUnconfirmed && alightMemo.unconfirmedReason) {
          resolvedDirUnconfByCode[endCode] = alightMemo.unconfirmedReason;
        }
      }
    }
    if (dest) {
      var tailStep = '';
      if (lm.mode === 'walk') tailStep = '【徒歩】公式徒歩' + lm.officialWalkMin + '分（ベビーカー目安 ' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '）';
      else if (lm.mode === 'toei_bus') tailStep = '【都バス】' + lm.label + '（目安 ' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '）';
      if (tailStep) {
        if (res.isReturn) evSteps.unshift(tailStep);
        else evSteps.push(tailStep);
      }
    }

    /* 当日に自分で確認することリストを自動抽出 */
    var seenSt = {};
    var routeTelItems = [];
    (activeMeta.routeStations || []).forEach(function (sc) {
      if (seenSt[sc]) return;
      seenSt[sc] = true;
      var st = stations[sc];
      if (!st) return;
      if (st.bf && st.bf.tel) {
        routeTelItems.push({ code: sc, name: st.name, line: LINE_NAME[st.line], tel: st.bf.tel });
      }
      var eg = st.evGuide || {};
      if (eg.needsPlatformCheck) {
        checkItems.push(st.name + '駅：乗る電車が何番線発か、改札の発車案内表示で確認');
      } else if (resolvedDirUnconfByCode[sc]) {
        checkItems.push(st.name + '駅：' + resolvedDirUnconfByCode[sc]);
      }
      if (eg.groundSingleNonOfficial) {
        checkItems.push(st.name + '駅：エレベーター出口は非公式1資料のみのため現地・構内図で確認');
      }
      if (dest && dest.exitEvGaps && dest.exitEvGaps[sc]) {
        var gp = dest.exitEvGaps[sc];
        var usedExits = (resolvedExitsByCode[sc] && resolvedExitsByCode[sc].length) ? resolvedExitsByCode[sc] : gp.evExits;
        checkItems.push(st.name + '駅：施設公式は' + gp.officialExits.join('・') + '出口だが今回のEV出口は' + usedExits.join('・') + '（徒歩時間・道順を事前確認）');
      }
    });
    (activeMeta.xferEvents || []).forEach(function (x) {
      if (x.needsStaff) checkItems.push(x.fromName + '駅乗換：改札を出る前に駅員へ乗り換えを申告（IC/切符の扱い確認）');
      if (x.ground) checkItems.push(x.fromName + '駅乗換：地上を歩くため雨天・信号待ちに注意');
      if (x.stepFreeUnconfirmed) checkItems.push(x.fromName + '〜' + x.toName + '：地下通路途中に段差が無いか現地確認');
    });
    if (dest) {
      if (dest.badges.maleAccess === 'unknown') checkItems.push(dest.name + '：パパが授乳室に入れるか未確認（必要なら事前電話）');
      if (dest.badges.diningCardNote) checkItems.push(dest.name + 'の食事：' + dest.badges.diningCardNote);
      if (dest.badges.reservationReq) checkItems.push(dest.name + '：' + (dest.badges.reservationShort || '予約・整理券を確認'));
    }
    checkItems.push('各駅エレベーターの使える時間・当日の点検停止がないか（前日〜当日に都営公式構内図・駅窓口で確認）');

    /* コピー用テキスト */
    var destTitle = dest ? dest.name : (stTo.name + '駅');
    var copyLines = [
      '【子連れお出かけ当日メモ】' + (STATE.selectedDate ? STATE.selectedDate + ' ' : '') + (res.isReturn ? (destTitle + ' → ' + stTo.name + '駅（帰り）') : (stFrom.name + '駅 → ' + destTitle)),
      '■ プラン（' + planLbl + '）：' + startTimeLine,
      '■ 乗る電車：',
      rideLines.map(function (r, i) { return '  ' + (i + 1) + '. ' + r; }).join('\n'),
      '■ 駅エレベーター手順：',
      evSteps.map(function (e, i) { return '  ' + (i + 1) + '. ' + e; }).join('\n'),
      '■ 当日・事前に確認すること：',
      checkItems.slice(0, 8).map(function (c) { return '  ・' + c; }).join('\n'),
      '■ 困ったときの駅の電話（稼働状況・道案内の相談）：',
      routeTelItems.map(function (t) { return '  ・' + t.name + '（' + t.line + '）：' + t.tel; }).join('\n')
    ].join('\n');

    return {
      copyText: copyLines,
      html: '<div class="card day-memo-card" id="day-memo-card">' +
        '<div class="day-memo-head">' +
          '<div>' +
            '<h3>📋 当日もちあるきメモ（短いまとめ・' + esc(planLbl) + '）</h3>' +
            '<p class="sub-desc" style="margin:2px 0 0">長い画面を見返さずに動けるよう要点を1か所にまとめました。メモ帳やLINEにそのままコピーできます。</p>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px">' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-copy-day-memo">このメモをコピー</button>' +
            '<span id="day-memo-copy-msg" style="font-size:0.84rem;color:#0F766E;font-weight:700"></span>' +
          '</div>' +
        '</div>' +
        '<div class="day-memo-grid">' +
          '<div class="day-memo-sec">' +
            '<h4>① 出発と乗る電車</h4>' +
            '<div style="font-weight:700;margin-bottom:5px;color:#0B4F78">' + esc(startTimeLine) + '</div>' +
            '<ol>' + rideLines.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ol>' +
          '</div>' +
          '<div class="day-memo-sec">' +
            '<h4>② 各駅のエレベーター手順</h4>' +
            '<ol>' + evSteps.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ol>' +
          '</div>' +
          '<div class="day-memo-sec">' +
            '<h4>③ 当日・事前に確認すること</h4>' +
            '<ul>' + checkItems.slice(0, 8).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>' +
          '</div>' +
          '<div class="day-memo-sec">' +
            '<h4>④ 迷った・使えないときの駅の電話</h4>' +
            '<p style="margin:0 0 6px;font-size:0.83rem;color:#486581">改札の駅員・インターホン、または下記へ稼働状況や道順を相談できます。</p>' +
            '<div class="ev-trouble-tels">' + routeTelItems.map(function (t) {
              return '<a class="tel-pill" href="tel:' + esc(t.tel.replace(/[^0-9]/g, '')) + '">📞 ' + esc(t.name + '（' + t.line + '）') + ' ' + esc(t.tel) + '</a>';
            }).join('') + '</div>' +
          '</div>' +
        '</div>' +
      '</div>'
    };
  }

  /* エレベーターが見つからない・故障や点検で使えない時の行動ガイド */
  function renderEvTroubleGuideCard(activeMeta) {
    var stations = STATE.appData.stations;
    var seen = {};
    var tels = [];
    var altNotes = [];
    (activeMeta.routeStations || []).forEach(function (sc) {
      if (seen[sc]) return;
      seen[sc] = true;
      var st = stations[sc];
      if (!st) return;
      if (st.bf && st.bf.tel) {
        tels.push({ name: st.name, line: LINE_NAME[st.line], tel: st.bf.tel });
      }
      if (st.bf && st.bf.altExits && st.bf.altExits.length) {
        altNotes.push(st.name + '駅：閉鎖中の出口の代替として ' + st.bf.altExits.join('・') + ' 出口の案内あり');
      }
    });

    return '<div class="card ev-trouble-card">' +
      '<h3>🆘 エレベーターが見つからない・点検や故障で使えないときは</h3>' +
      '<ol style="margin:0;padding-left:20px;font-size:0.89rem;line-height:1.6">' +
        '<li><strong>駅構内で見つからないとき：</strong>無理に階段・エスカレーターを使わず、改札の駅員または改札・ホームのインターホンでお尋ねください。</li>' +
        '<li><strong>出発前や点検・故障が心配なとき：</strong>利用する駅の電話番号（下記）に、当日のエレベーター稼働状況や介助・道順を相談できます。<br>' +
          '<small style="color:#486581">※ページ下の「公共交通事業者への直接の問合せは行わないでください」は<strong>このアプリの表示内容や不具合についてのお願い</strong>です。当日の駅利用・エレベーター稼働の確認は駅の窓口へお問い合わせください。</small>' +
        '</li>' +
        '<li><strong>代わりの出口・別の道順について：</strong>' +
          (altNotes.length
            ? esc(altNotes.join(' ／ ')) + '。その他の駅では故障時の代替出口や迂回経路はデータに無いため、駅員にご確認ください。'
            : 'このルートの各駅で故障時の代替出口や迂回経路はデータに無いため、使えない場合は駅員にご確認ください。') +
        '</li>' +
      '</ol>' +
      (tels.length ? (
        '<div style="margin-top:8px;font-size:0.85rem;font-weight:700;color:#78350F">このルート上の駅の電話番号（出発・乗換・到着）：</div>' +
        '<div class="ev-trouble-tels">' + tels.map(function (t) {
          return '<a class="tel-pill" href="tel:' + esc(t.tel.replace(/[^0-9]/g, '')) + '">📞 ' + esc(t.name + '（' + t.line + '）') + ' ' + esc(t.tel) + '</a>';
        }).join('') + '</div>'
      ) : '') +
    '</div>';
  }

  /* ---------- STEP 2: ベビーカー移動時間と駅エレベーター診断 ---------- */
  function renderRoutePanel() {
    if (!STATE.appData || !STATE.ttIndex) return;
    renderRouteTopContextBars();
    var dest = STATE.routeTargetType === 'dest' ? STATE.appData.dests[STATE.routeDestId] : null;
    var toCode = STATE.routeTargetType === 'station' ? STATE.routeToStation : null;
    var targetMin = STATE.routeTimeMode === 'arrive' ? STATE.arriveTimeMin : STATE.departTimeMin;

    var res = L.estimateStrollerJourney(STATE.appData, STATE.ttIndex, {
      fromCode: STATE.origin,
      toCode: toCode,
      dest: dest,
      selectedDate: STATE.selectedDate,
      dayType: STATE.dayType,
      svc: STATE.svc,
      timeMode: STATE.routeTimeMode,
      targetTimeMin: targetMin,
      evWaitPerUse: STATE.evWait,
      isReturn: STATE.routeDir === 'ret'
    });

    if (!res) {
      $('route-result').innerHTML = '<div class="card"><p>この条件で経路を計算できませんでした。別の時刻や駅をお試しください。</p></div>';
      return;
    }

    var schedInfo = res.scheduleInfo || getActiveSchedule();
    var lm = res.breakdown.lastMile;
    var scheduleSummaryLabel = (lm.mode === 'toei_bus')
      ? ('地下鉄: ' + schedInfo.trainLabel + ' ／ 都バス: ' + lm.busScheduleLabel)
      : (lm.mode === 'toei_bus_missing'
        ? ('地下鉄: ' + schedInfo.trainLabel + ' ／ 都バス: 元データ未収録')
        : schedInfo.trainLabel);

    var useSafePlan = (res.schedule.mode === 'arrive' && res.schedule.hasDistinctSafeTrain && STATE.routePlanChoice === 'safe');
    var activeTrip = useSafePlan ? res.safeTrip : res.representative;
    var activeMeta = useSafePlan ? res.safeMeta : {
      routeStations: res.routeStations,
      stationPassMin: res.stationPassMin,
      stationWarnings: res.stationWarnings,
      xferEvents: res.transfers
    };
    STATE.lastRouteStations = activeMeta.routeStations.slice();

    var stations = STATE.appData.stations;
    var stFrom = stations[res.fromCode];
    var stTo = stations[activeTrip.to || res.toCode];
    var destTitle = dest ? dest.name : (stTo.code + ' ' + stTo.name + '駅');
    var headingTitle = res.isReturn
      ? (destTitle + ' → ' + stTo.name + '駅（帰り）')
      : (stFrom.name + '駅 → ' + destTitle + '（行き）');

    var maxBar = Math.max(res.strollerMax, res.adultTotal, 10);
    var pctAdult = Math.round((res.adultTotal / maxBar) * 100);
    var pctMin = Math.round((res.strollerMin / maxBar) * 100);
    var pctRange = Math.max(4, Math.round(((res.strollerMax - res.strollerMin) / maxBar) * 100));

    var html = '';

    /* 選択日の休館・長期休館・区外利用不可・整理券などの「行ってみたら入れない」事前警告 */
    if (dest) {
      var closedCheck = L.checkDestClosedOnDate(dest, STATE.selectedDate);
      if (dest.badges.longClosed) {
        html += '<div class="alert-box alert-danger"><strong>⚠ 長期休館中の施設です：</strong> ' +
          esc(dest.details['休館改装'] ? dest.details['休館改装'].v : '') + '</div>';
      } else if (closedCheck.closed) {
        html += '<div class="alert-box alert-danger"><strong>⚠ 選択した日（' + esc(STATE.selectedDate) + '）は休館日の可能性があります：</strong> ' +
          esc(closedCheck.label) + '<br><small>※上部の「お出かけの日」を変更すると、別の日の時刻表・休館判定に切り替えられます。</small></div>';
      } else if (closedCheck.kind === 'holiday_open') {
        html += '<div class="alert-box alert-warn"><strong>ℹ 休館日の注意：</strong> ' + esc(closedCheck.label) + '</div>';
      }
      if (dest.badges.residentRestriction === 'ng') {
        html += '<div class="alert-box alert-danger"><strong>⚠ 利用制限（区外不可）：</strong> ' +
          esc(dest.details['利用条件'] ? dest.details['利用条件'].v : dest.badges.residentNote) + '</div>';
      }
      if (dest.badges.reservationMode === 'ticket_weekend' && schedInfo.facilitySvc === 'we') {
        html += '<div class="alert-box alert-warn"><strong>⚠ 土日祝の整理券・入場制限に注意：</strong> ' +
          esc(dest.details['予約'] ? dest.details['予約'].v : dest.badges.reservationShort) + '</div>';
      } else if (dest.badges.reservationMode === 'required') {
        html += '<div class="alert-box alert-warn"><strong>⚠ 事前予約・時間指定が必要：</strong> ' +
          esc(dest.details['予約'] ? dest.details['予約'].v : dest.badges.reservationShort) + '</div>';
      }
      if (dest.badges.ageRestrictUnder2) {
        html += '<div class="alert-box alert-warn"><strong>⚠ 対象年齢の注意：</strong> 屋内遊び（キッザニア東京）は3〜15歳向けで、大人と2歳以下のみでは入場できません。</div>';
      }
    }

    /* GTFS有効期間外や年末年始特別ダイヤ・都バス便データ未収録の正直なお知らせ */
    if (schedInfo.trainOutOfRange) {
      var tc = STATE.appData.meta && STATE.appData.meta.trainCalendar;
      html += '<div class="alert-box alert-info"><strong>ℹ 時刻表データの期間外：</strong>選択した日（' + esc(STATE.selectedDate) + '）は都営地下鉄GTFSの収録期間（' + esc(tc ? (tc.validFrom + '〜' + tc.validTo) : '') + '）外のため、曜日・祝日から参考計算しています。</div>';
    }
    if (lm.mode === 'toei_bus_missing') {
      html += '<div class="alert-box alert-warn"><strong>⚠ 都営バスの時刻表が元データに未収録の日です：</strong>' +
        esc(lm.label) + '（' + esc(STATE.selectedDate) + '）は、都営バスGTFSのカレンダーで特別ダイヤが指定されていますが元データに便が収録されていないため、<strong>最寄り都営駅までを計算</strong>しています。当日の運行時刻は都営バス公式案内でご確認ください。</div>';
    } else {
      if (lm.mode === 'toei_bus' && lm.busPartialMissing && lm.busPartialMissing.length) {
        html += '<div class="alert-box alert-info"><strong>ℹ 都営バス年末年始データのお知らせ：</strong>' + esc(STATE.selectedDate) + 'は ' + esc(lm.busPartialMissing.join('・')) + ' の便が元GTFSデータに未収録のため、実便データのある系統のみで計算しています。</div>';
      }
      if (res.missingBusAlternatives && res.missingBusAlternatives.length) {
        var missNames = res.missingBusAlternatives.map(function (m) { return m.label; }).join('、');
        html += '<div class="alert-box alert-info"><strong>ℹ 都営バス別ルートのお知らせ：</strong>' + esc(STATE.selectedDate) + 'は「' + esc(missNames) + '」の便が元GTFSデータに未収録のため、実便データのある「' + esc(lm.label) + '」で計算しています。</div>';
      }
    }

    /* 帰りの別路線同駅名降車の親切メッセージ */
    if (res.sameNameExitNote) {
      html += '<div class="alert-box alert-info"><strong>ℹ 帰りの降車駅：</strong>' + esc(res.sameNameExitNote) + '</div>';
    }

    /* EVのみ未確認乗換（東日本橋〜馬喰横山 西馬込方面）を自動回避した理由の説明 */
    if (res.avoidedUnconfirmedNote) {
      html += '<div class="alert-box alert-info"><strong>ℹ ベビーカー向け別ルートを選択した理由：</strong>' + esc(res.avoidedUnconfirmedNote) + '</div>';
    }

    /* 駅バリアフリー注意点 */
    if (activeMeta.stationWarnings.length) {
      html += '<div class="alert-box alert-warn"><strong>⚠ 通過駅・乗換の注意点（都営公式 駅設備データ）：</strong><ul style="margin:6px 0 0 18px;padding:0">' +
        activeMeta.stationWarnings.map(function (w) {
          return '<li><strong>' + esc(w.code + ' ' + w.name) + '</strong>：' + esc(w.text) + '</li>';
        }).join('') + '</ul></div>';
    }

    /* 末端未収録の正直な案内 */
    if (res.incompleteTail && lm.mode !== 'toei_bus_missing') {
      html += '<div class="alert-box alert-info"><strong>ℹ 計算範囲のお知らせ：</strong>' +
        esc(res.breakdown.lastMile.label) +
        (res.breakdown.lastMile.routeText ? '<br><strong>公式の行き方案内：</strong>' + esc(cleanDisplayText(res.breakdown.lastMile.routeText)) : '') +
        '</div>';
    } else if (res.breakdown.lastMile.mode === 'toei_bus' && res.breakdown.lastMile.walkAfterUnknown) {
      html += '<div class="alert-box alert-info"><strong>ℹ バス停からの徒歩について：</strong>都営バスの乗車・待ち時間は時刻表から計算していますが、<strong>停留所から施設までの徒歩分数は公式案内に記載がないため含まれていません</strong>。その分だけ早めにお出かけください。</div>';
    }

    /* 隣駅など短い乗車区間でEV時間が大半を占める場合の親切ヒント */
    if (res.breakdown.strollerSubwayMin <= 4 && res.breakdown.strollerStationMid >= 10 && !res.breakdown.lastMile.mode.match(/bus|other/)) {
      html += '<div class="alert-box alert-info"><strong>ℹ 近い区間のお知らせ：</strong>この区間は電車の乗車が短く（' + res.breakdown.strollerSubwayMin + '分）、駅エレベーターの移動時間が大半を占めます。お天気や体力に余裕があれば、地上をそのまま歩いた方が早い場合もあります。</div>';
    }

    /* 具体的な時刻アドバイス（着きたい時刻逆算 / 出発時刻検索） */
    var sch = res.schedule;
    var adviceHtml = '';
    var xferText = res.busTransfers
      ? ('地下鉄乗換 ' + activeTrip.transfers + '回 ＋ 都バス乗換 1回（計 ' + (activeTrip.transfers + 1) + '回）')
      : ('乗換 ' + activeTrip.transfers + '回');

    if (sch.mode === 'arrive') {
      var startPlaceLbl = res.isReturn ? '目的地を出る時刻' : (stFrom.name + '駅に着く時刻');
      var midSel = !useSafePlan ? ' is-selected' : '';
      var safeSel = useSafePlan ? ' is-selected' : '';
      var midArrNote = sch.estArrivalFastStr === sch.estArrivalSlowStr
        ? ('予定の電車に乗れた場合の到着目安：' + sch.estArrivalMidStr + '頃')
        : ('予定の電車に乗れた場合の到着目安：' + sch.estArrivalMidStr + '頃（降車後スムーズ ' + sch.estArrivalFastStr + '〜長め ' + sch.estArrivalSlowStr + '）');

      var midDelayHtml = '';
      if (sch.midDelayedMissedTrain) {
        midDelayHtml = '<div class="plan-delay-warn">⚠ <strong>' + esc(sch.midStartStr) + '駅着のまま</strong>、出発駅や乗換のエレベーター待ちが長め（' + sch.evMaxPerUse + '分/回）になると予定の電車に間に合わず、<strong>' + esc(sch.midDelayedArrStr) + '頃着（所要 ' + sch.midDelayedTotalMin + '分）</strong>になる試算です' +
          (sch.midDelayedArrMin > res.targetTimeMin ? '（' + esc(sch.targetTime) + 'に遅れる可能性あり → 右の余裕プラン推奨）' : '') + '。</div>';
      } else if (sch.midMayExceedTarget) {
        midDelayHtml = '<div class="plan-delay-warn">⚠ 混雑やエレベーター待ちが長めだと ' + esc(sch.targetTime) + ' を過ぎる可能性があります（余裕プラン推奨）。</div>';
      }

      /* 実際に使う移動手段だけで余裕プランの想定条件を書く（地下鉄のみなのに「バス混雑想定」と出さない！） */
      var safeAssumes = ['EV ' + sch.evMaxPerUse + '分/回'];
      if (lm.mode === 'walk') safeAssumes.push('歩行遅め');
      else if (lm.mode === 'toei_bus') {
        safeAssumes.push('バス混雑想定');
        if (lm.walkAfterMin) safeAssumes.push('歩行遅め');
      }
      var safeTitle = '遅れにくい余裕プラン（' + safeAssumes.join('・') + '想定）';

      adviceHtml = '<div class="advice-box">' +
        '<strong>' + esc(sch.targetTime) + ' に着くための出発プラン（' + esc(scheduleSummaryLabel) + '＋仮定）</strong>' +
        '<div class="plan-cards-grid">' +
          '<div class="plan-card' + midSel + '">' +
            '<div class="plan-card-title">基本プラン（エレベーター ' + sch.evMidPerUse + '分/回の仮定）</div>' +
            '<div class="plan-card-big">' + esc(startPlaceLbl) + ' ' + esc(sch.midStartStr) + ' → ' + esc(sch.midTrainDepStr) + '発</div>' +
            '<div style="font-size:0.82rem;color:#486581;margin-top:-2px">※ご自宅から駅までの徒歩時間は含まれません（家〜駅の分だけ早めに出発）</div>' +
            '<div class="plan-card-sub">' + esc(stFrom.name) + ' ' + esc(sch.midTrainDepStr) + '発 → ' + esc(stTo.name) + ' ' + esc(sch.midTrainArrStr) + '着 ／ <strong>所要 ' + res.strollerMid + '分</strong>（' + esc(sch.midStartStr) + '→' + esc(sch.estArrivalMidStr) + '）</div>' +
            '<div class="plan-card-note">' + esc(midArrNote) + '</div>' +
            midDelayHtml +
            (sch.hasDistinctSafeTrain ? '<div style="margin-top:6px"><button type="button" class="btn btn-sm ' + (!useSafePlan ? 'btn-primary' : 'btn-outline') + '" data-plan-choice="mid">' + (!useSafePlan ? '✓ 下の道順・当日メモで表示中' : 'この便の道順・当日メモを見る') + '</button></div>' : '') +
          '</div>' +
          (sch.hasDistinctSafeTrain ? (
            '<div class="plan-card' + safeSel + '">' +
              '<div class="plan-card-title">' + esc(safeTitle) + '</div>' +
              '<div class="plan-card-big">' + esc(startPlaceLbl) + ' ' + esc(sch.safeStartStr) + ' → ' + esc(sch.safeTrainDepStr) + '発</div>' +
              '<div style="font-size:0.82rem;color:#486581;margin-top:-2px">※ご自宅から駅までの徒歩時間は含まれません（家〜駅の分だけ早めに出発）</div>' +
              '<div class="plan-card-sub">' + esc(stFrom.name) + ' ' + esc(sch.safeTrainDepStr) + '発 → ' + esc(stTo.name) + ' ' + esc(sch.safeTrainArrStr) + '着 ／ <strong>最大想定 ' + sch.safeTotalMin + '分</strong>（' + esc(sch.safeStartStr) + '→' + esc(sch.estArrivalSafeStr) + '）</div>' +
              '<div class="plan-card-note">エレベーター待ち等が長め（' + sch.evMaxPerUse + '分/回）でも ' + esc(sch.estArrivalSafeStr) + '頃に着く試算（通常通りなら ' + esc(sch.estArrivalSafeMidStr) + '頃）</div>' +
              '<div style="margin-top:6px"><button type="button" class="btn btn-sm ' + (useSafePlan ? 'btn-primary' : 'btn-outline') + '" data-plan-choice="safe">' + (useSafePlan ? '✓ 下の道順・当日メモで表示中' : 'この便の道順・当日メモを見る') + '</button></div>' +
            '</div>'
          ) : '') +
        '</div>' +
        '<div class="adult-ref-line">' +
          '参考（大人1人の場合）：' + esc(startPlaceLbl) + ' <span class="adult-time-plain">' + esc(sch.adultStartStr) + '頃</span>（所要 約' + res.adultTotal + '分 → ' + esc(sch.adultArrStr) + '着）' +
        '</div>' +
        (res.incompleteTail ? '<div style="margin-top:4px;font-size:0.86rem;color:#78350F">※駅からの徒歩・他社線・未収録バスの時間は未加算のため、上記は最寄り都営駅に着く試算です。その先の移動分だけ早めに出発してください。</div>' : '') +
      '</div>';
    } else {
      var destLabel = res.isReturn ? (stTo.name + '駅（地上）への到着試算') : (destTitle + 'への到着試算');
      adviceHtml = '<div class="advice-box">' +
        '<strong>' + esc(sch.departTime) + ' に出発する場合の到着試算（' + esc(scheduleSummaryLabel) + '＋仮定）</strong>' +
        '<div class="advice-grid">' +
          '<div class="advice-cell"><small>' + esc(destLabel) + '（ベビーカー・EV ' + sch.evMidPerUse + '分/回設定）</small><strong>' + esc(sch.arrMidStr) + '頃（所要 ' + res.strollerMid + '分）</strong><small>スムーズ ' + esc(sch.arrFastStr) + ' 〜 1本遅れ・混雑時 ' + esc(sch.arrSlowStr) + '頃 ／ 参考：大人1人なら ' + esc(sch.arrAdultStr) + '頃</small></div>' +
          '<div class="advice-cell"><small>乗る電車の試算（' + esc(stFrom.name) + '駅発）</small><strong>' + esc(sch.trainDepStr) + '発 → ' + esc(stTo.name) + ' ' + esc(sch.trainArrStr) + '着</strong><small>' + esc(xferText) + '</small></div>' +
        '</div>' +
        '<div style="margin-top:6px;font-size:0.85rem;color:#486581">※エレベーターの待ち・探す時間は実測データが無いため仮定による試算です（設定 ' + sch.evMidPerUse + '分/回、スムーズ仮定 ' + sch.evMinPerUse + '分/回、混雑仮定 ' + sch.evMaxPerUse + '分/回）。上の設定で調整できます。</div>' +
      '</div>';
    }

    var adultSourceTag = res.breakdown.lastMile.mode === 'toei_bus'
      ? '都営時刻表（地下鉄＋都バス）'
      : (res.breakdown.lastMile.mode === 'walk' ? '都営時刻表＋徒歩' : '都営公式時刻表');
    var adultXferLabel = res.busTransfers
      ? ('地下鉄乗換 ' + res.adultRep.transfers + '回＋都バス1回')
      : ('乗換 ' + res.adultRep.transfers + '回');
    var xferDiffNote = '';
    if (res.routeDiffReason === 'avoided_unconfirmed_ev') {
      xferDiffNote = '（ベビーカーはエレベーター完結が確認できる別ルートを自動選択）';
    } else if (res.routeDiffReason === 'avoided_no_platform_ev') {
      xferDiffNote = '（ベビーカーはホームEVのない駅での乗換を自動回避）';
    } else if (res.routeDiffReason === 'fewer_transfers') {
      xferDiffNote = '（ベビーカーでは乗換の少ないルートを自動選択）';
    } else if (res.routeDiffReason === 'stroller_ev_optimized') {
      xferDiffNote = '（ベビーカーではEV回数等を含めて移動しやすいルートを自動選択）';
    }

    var rangeNoteHtml = (sch.mode === 'arrive' && sch.hasDistinctSafeTrain)
      ? ('※幅 ' + L.formatMinRange(res.strollerMin, res.strollerMax) + ' は、出発・乗換・到着の全EV回数を ' + sch.evMinPerUse + '〜' + sch.evMaxPerUse + '分/回で変えた総所要目安（上の余裕プラン最大想定 ' + (sch.safeTotalMin || res.strollerMax) + '分に対応）です。')
      : (sch.mode === 'depart'
        ? ('※幅 ' + L.formatMinRange(res.strollerMin, res.strollerMax) + ' は、出発・乗換・到着の全EV回数を ' + sch.evMinPerUse + '〜' + sch.evMaxPerUse + '分/回で変えた総所要目安（スムーズ ' + sch.arrFastStr + '頃〜1本遅れ・混雑時 ' + sch.arrSlowStr + '頃に対応）です。')
        : ('※幅 ' + L.formatMinRange(res.strollerMin, res.strollerMax) + ' は、出発・乗換・到着の全EV回数を ' + sch.evMinPerUse + '〜' + sch.evMaxPerUse + '分/回で変えた総所要目安です。'));

    /* メイン結果ヒーロー */
    html += '<div class="result-hero">' +
      '<div class="result-hero-top">' +
        '<div>' +
          '<h3 class="result-route-title">' + esc(headingTitle) + '</h3>' +
          '<p class="sub-desc">' + esc(scheduleSummaryLabel) + '・' + res.evalHour + '時台の実便で計算（' + esc(xferText) + '）</p>' +
        '</div>' +
        (dest ? '<button type="button" class="btn btn-outline btn-sm" id="btn-route-dest-detail">この施設の設備・出典を見る</button>' : '') +
      '</div>' +

      adviceHtml +

      '<div class="time-compare-cards">' +
        '<div class="time-box adult-box">' +
          '<div class="time-box-lbl">大人1人の目安 <span class="tag tag-real">' + esc(adultSourceTag) + '</span></div>' +
          '<div class="time-big">約 ' + res.adultTotal + ' 分</div>' +
          '<div class="time-sub">' + esc(adultXferLabel) + ' ／ 階段・エスカレーターで移動' + esc(xferDiffNote) + '</div>' +
        '</div>' +
        '<div class="time-box stroller-box">' +
          '<div class="time-box-lbl">ベビーカーの試算 <span class="tag tag-assume">仮定：EV ' + STATE.evWait + '分/回（幅 ' + sch.evMinPerUse + '〜' + sch.evMaxPerUse + '分/回）</span></div>' +
          '<div class="time-big">' + res.strollerMid + ' 分 <span style="font-size:1.05rem;font-weight:800">（幅 ' + L.formatMinRange(res.strollerMin, res.strollerMax) + '）</span></div>' +
          '<div class="time-sub">大人1人より <strong>+' + res.diffMid + '分（幅 +' + L.formatMinRange(res.diffMin, res.diffMax) + '）</strong> ／ エレベーター計 <strong>' + res.breakdown.totalEvUses + '回</strong><br><small style="color:#486581">' + esc(rangeNoteHtml) + '</small></div>' +
        '</div>' +
      '</div>' +

      /* 視覚バー比較 */
      '<div class="bar-compare">' +
        '<div class="bar-row">' +
          '<span>大人1人</span>' +
          '<div class="bar-track"><div class="bar-fill-adult" style="width:' + pctAdult + '%"></div></div>' +
          '<span>約' + res.adultTotal + '分</span>' +
        '</div>' +
        '<div class="bar-row">' +
          '<span>ベビーカー</span>' +
          '<div class="bar-track">' +
            '<div class="bar-fill-min" style="width:' + pctMin + '%"></div>' +
            '<div class="bar-fill-range" style="left:' + pctMin + '%;width:' + Math.min(100 - pctMin, pctRange) + '%"></div>' +
          '</div>' +
          '<span>' + L.formatMinRange(res.strollerMin, res.strollerMax) + '</span>' +
        '</div>' +
      '</div>' +

      /* 合計がそのまま足し算で一致する3内訳カード */
      '<div class="breakdown-grid">' +
        '<div class="bd-item">' +
          '<span class="tag tag-real">都営駅データ</span> × <span class="tag tag-assume">仮定・実測なし</span> ① 出発・到着駅のエレベーター' +
          '<strong>' + res.breakdown.strollerStationMid + '分（幅 ' + L.formatMinRange(res.breakdown.strollerStationMin, res.breakdown.strollerStationMax) + '）</strong>' +
          '<small>出発駅 ' + res.breakdown.originEvCount + '回 ＋ 到着駅 ' + res.breakdown.destEvCount + '回（大人1人は計' + res.breakdown.adultStationMin + '分目安）</small>' +
        '</div>' +
        '<div class="bd-item">' +
          '<span class="tag tag-real">都営公式時刻表</span> ② 地下鉄（' + (res.timeMode === 'depart' ? '待ち＋乗車' : '乗車') + (res.breakdown.xferEvCount ? '＋乗換' : '') + '）' +
          '<strong>' + res.breakdown.strollerSubwayMin + '分' + (res.breakdown.strollerSubwayRange[0] !== res.breakdown.strollerSubwayRange[1] ? '（幅 ' + L.formatMinRange(res.breakdown.strollerSubwayRange[0], res.breakdown.strollerSubwayRange[1]) + '）' : '') + '</strong>' +
          '<small>' + (res.breakdown.xferEvCount ? ('ベビーカー乗換エレベーター仮定 ' + res.breakdown.xferEvCount + '回込み ／ ') : '') + '大人1人の地下鉄は ' + res.breakdown.adultSubwayMin + '分</small>' +
        '</div>' +
        '<div class="bd-item">' +
          renderLastMileBreakdown(res.breakdown.lastMile) +
        '</div>' +
      '</div>' +
    '</div>';

    /* 大回り・ルート違いの比較表 */
    html += renderRouteComparisonCard(res);

    /* 当日もちあるきメモ（短いまとめ） */
    var memoObj = renderDayMemoCard(res, dest, activeTrip, activeMeta, useSafePlan);
    html += memoObj.html;

    /* ステップごとのタイムライン（駅エレベーター案内・公式構内図・途中おむつ替え） */
    var planBannerNote = useSafePlan
      ? '現在表示中：<strong>遅れにくい余裕プラン（' + esc(sch.safeTrainDepStr) + '発）</strong>の道順と乗換時刻'
      : (sch.mode === 'arrive'
        ? '現在表示中：<strong>基本プラン（' + esc(sch.midTrainDepStr) + '発）</strong>の道順と乗換時刻'
        : '現在表示中：<strong>出発時刻からの試算（' + esc(sch.trainDepStr) + '発）</strong>の道順と乗換時刻');

    html += '<div class="card timeline-card">' +
      '<h3>移動の順番と、駅でのエレベーター確認・途中のおむつ替え</h3>' +
      '<p class="sub-desc">' + planBannerNote + '。各駅の<strong>都営公式ページ（構内図）</strong>・一般地図の出入口参考情報・通過時刻に開いているおむつ替え場所を順番に確認できます。</p>' +
      '<div class="timeline">' +
        renderTimeline(res, dest, activeTrip, activeMeta) +
      '</div>' +
    '</div>';

    /* エレベーターが見つからない・使えない時の行動ガイド */
    html += renderEvTroubleGuideCard(activeMeta);

    $('route-result').innerHTML = html;

    var btnCopyMemo = $('btn-copy-day-memo');
    if (btnCopyMemo) {
      btnCopyMemo.addEventListener('click', function () {
        var txt = memoObj.copyText;
        var msgEl = $('day-memo-copy-msg');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            if (msgEl) msgEl.textContent = 'コピーしました！';
          }).catch(function () {
            if (msgEl) msgEl.textContent = 'コピーに失敗しました';
          });
        } else {
          var ta = document.createElement('textarea');
          ta.value = txt;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); if (msgEl) msgEl.textContent = 'コピーしました！'; } catch (e) {}
          document.body.removeChild(ta);
        }
      });
    }

    var btnDetail = $('btn-route-dest-detail');
    if (btnDetail && dest) {
      btnDetail.addEventListener('click', function () { openDestDetailModal(dest.id); });
    }
    $('route-result').querySelectorAll('[data-plan-choice]').forEach(function (b) {
      b.addEventListener('click', function () {
        STATE.routePlanChoice = b.getAttribute('data-plan-choice');
        renderRoutePanel();
      });
    });
    $('route-result').querySelectorAll('[data-jump-station-map]').forEach(function (b) {
      b.addEventListener('click', function () {
        jumpToStationMap(b.getAttribute('data-jump-station-map'));
      });
    });
    $('route-result').querySelectorAll('[data-jump-hoko]').forEach(function (b) {
      b.addEventListener('click', function () {
        jumpToHokonaviArea(b.getAttribute('data-jump-hoko'), b.getAttribute('data-jump-hoko-preset'));
      });
    });
  }

  function renderLastMileBreakdown(lm) {
    if (lm.mode === 'walk') {
      return '<span class="tag tag-obs">歩行実測データ</span> ③ 駅からの徒歩' +
        '<strong>' + lm.strollerTyp + '分' + (lm.strollerAvg !== lm.strollerSlow ? '（幅 ' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '）' : '') + '</strong>' +
        '<small>公式徒歩' + lm.officialWalkMin + '分をベビーカーの歩く速さで換算</small>';
    }
    if (lm.mode === 'toei_bus') {
      return '<span class="tag tag-real">都バス公式時刻表</span> ③ ' + esc(lm.label) +
        '<strong>' + lm.strollerTyp + '分（幅 ' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '）</strong>' +
        '<small>' + esc(lm.busScheduleLabel || '') + '：乗車目安' + lm.busRideMin + '分・約' + lm.tripsPerHour + '本/時（混雑時の1本見送り幅込み／停留所からの徒歩は別）</small>';
    }
    if (lm.mode === 'toei_bus_missing') {
      return '<span class="tag tag-warn">バス時刻表未収録</span> ③ ' + esc(lm.label) +
        '<strong>時間未加算</strong><small>' + esc(lm.busScheduleLabel || '元GTFSデータにこの日の便が未収録') + '</small>';
    }
    if (lm.mode === 'other_transit') {
      return '<span class="tag tag-warn">時刻表対象外</span> ③ 駅の先（他社線乗換）' +
        '<strong>時間未加算</strong><small>他社線の時刻表は含まれないため都営駅までを計算</small>';
    }
    if (lm.mode === 'walk_unknown') {
      return '<span class="tag tag-warn">徒歩分未確認</span> ③ 駅の先' +
        '<strong>時間未加算</strong><small>公式案内で都営駅からの徒歩分数が確認できていません</small>';
    }
    return '<span class="tag tag-info">駅指定</span> ③ 到着駅まで<strong>0分</strong>';
  }

  function renderStationOsmBlock(st, exitInfo) {
    var oa = st.osmAccess;
    var officialHint = stationOfficialHint(st);
    var bf = st.bf;

    /* 公式案内に書かれている出口番号を抽出（例: A2, B3）し、一般地図で階段等扱いになっていたら矛盾させず注意喚起する */
    var officialExitRefs = [];
    if (exitInfo && exitInfo.text) {
      var matches = exitInfo.text.match(/[A-Z]\d+/g);
      if (matches) {
        matches.forEach(function (m) { if (officialExitRefs.indexOf(m) < 0) officialExitRefs.push(m); });
      }
    }

    if (oa && oa.hasAccessible) {
      var accChips = [];
      var stairRefs = [];
      var conflictRefs = [];
      oa.items.forEach(function (it) {
        var dirPrefix = it.dir ? ('駅の' + it.dir + ' ') : '';
        var lvJa = L.formatOsmLevel(it.level);
        if (it.kind === 'ev') {
          var lbl = L.formatExitTitle(it);
          if (lvJa) lbl += '（' + lvJa + '）';
          accChips.push('<span class="osm-chip">🛗 ' + esc(lbl) + ' ' + esc(dirPrefix) + '約' + it.distM + 'm</span>');
        } else if (it.wheelchair === 'yes') {
          var elbl = L.formatExitTitle(it) + (it.mixedStair ? '（階段口併設）' : '');
          accChips.push('<span class="osm-chip is-wheel">♿ ' + esc(elbl) + ' ' + esc(dirPrefix) + '約' + it.distM + 'm</span>');
        } else if (it.wheelchair === 'no' && it.ref) {
          if (officialExitRefs.indexOf(it.ref) >= 0) {
            if (conflictRefs.indexOf(it.ref) < 0) conflictRefs.push(it.ref);
          } else if (stairRefs.length < 6 && stairRefs.indexOf(it.ref) < 0) {
            stairRefs.push(it.ref + (it.note && it.note.indexOf('閉鎖') >= 0 ? '※閉鎖情報あり' : ''));
          }
        }
      });

      var conflictHtml = conflictRefs.length
        ? '<div class="route-note-box" style="margin-top:6px"><strong>⚠ 出口の確認注意：</strong>公式案内にある <strong>' + esc(conflictRefs.join('・')) + '出口</strong> は、一般の地図データ（OpenStreetMap）では階段等と登録されています。ベビーカーで通れる出口・エレベーター専用口を、<strong>' + esc(officialHint) + '</strong>で事前に確認してください。</div>'
        : '';

      return '<div class="osm-exit-box">' +
        '<div><strong>駅周辺のエレベーター・車いす通行可と登録された出入口</strong> <span class="tag tag-muted">参考：一般の地図データ</span></div>' +
        '<div class="osm-exit-chips">' + accChips.slice(0, 8).join('') + '</div>' +
        conflictHtml +
        (stairRefs.length ? '<div style="margin-top:5px;font-size:0.84rem;color:#475569">参考（階段のみ等と登録された出入口番号）：' + esc(stairRefs.join('、')) + '</div>' : '') +
        '<p class="osm-disclaimer">※誰でも編集できる一般の地図データ（OpenStreetMap）による駅中心から200m以内の参考情報です。他社線や周辺ビルのエレベーターが含まれたり、エスカレーターのみの出口が混ざることがあるため、<strong>最終確認は必ず' + esc(officialHint) + 'で行ってください。</strong></p>' +
      '</div>';
    }

    var evExistPrefix = (bf && bf.oneRoute === '○')
      ? '都営公式データでは、この駅にエレベーターがあります（地上〜ホームまで段差なし）。ただし、具体的な出口番号・位置は一般の地図データに未掲載のため、'
      : '具体的な出口番号・位置は一般の地図データに未掲載のため、';
    return '<div class="osm-exit-box">' +
      '<p class="osm-disclaimer" style="margin:0">ℹ ' + esc(evExistPrefix) + '<strong>' + esc(officialHint) + 'でエレベーターのある出口・改札をご確認ください。</strong></p>' +
    '</div>';
  }

  function renderStationCardStep(code, roleLabel, timeLabel, passMin, exitInfo, dest, showExitEvGap, activeDirKey) {
    var st = STATE.appData.stations[code];
    var bf = st.bf;
    var hasWarn = bf.warnings && bf.warnings.length > 0;

    /* ほこナビ歩道データ対応駅ボタン */
    var hokoJump = '';
    if (['S-01', 'E-27', 'E-01', 'E-28', 'S-02'].indexOf(code) >= 0) {
      hokoJump = '<button type="button" class="btn btn-ghost btn-sm" data-jump-hoko="shinjuku" data-jump-hoko-preset="sj-1">新宿の歩道・段差回避ルート →</button>';
    } else if (code === 'E-09') {
      var uenoPreset = getHokoPresetForDest(dest);
      hokoJump = '<button type="button" class="btn btn-ghost btn-sm" data-jump-hoko="ueno" data-jump-hoko-preset="' + esc(uenoPreset) + '">上野の歩道・段差回避ルート →</button>';
    }

    /* 公式ページの出口・アクセス案内 */
    var verifiedHtml = '';
    if (exitInfo && exitInfo.text) {
      var cleanEx = cleanDisplayText(exitInfo.text);
      if (exitInfo.status === 'verified') {
        verifiedHtml = '<div class="verified-exit-box"><strong>✓ 公式ページで確認済みの出口・行き方：</strong>' + esc(cleanEx) + '</div>';
      } else if (exitInfo.status === 'partial') {
        verifiedHtml = '<div class="route-note-box"><strong>ℹ 公式ページの出口・行き方案内（一部未確認あり）：</strong>' + esc(cleanEx) + '</div>';
      } else {
        var noteTitle = exitInfo.needsOther
          ? '公式ページの行き方案内（乗換先を含む案内）：'
          : '公式ページの行き方案内（都営駅の出口番号は未確認）：';
        verifiedHtml = '<div class="route-note-box"><strong>ℹ ' + noteTitle + '</strong>' + esc(cleanEx) + '</div>';
      }
    }

    var osmHtml = renderStationOsmBlock(st, exitInfo);

    /* 駅構内の多機能トイレ（おむつ交換台あり）を折りたたまずにすぐ表示 */
    var inStationHtml = '';
    if (st.stationToilets && st.stationToilets.length) {
      inStationHtml = '<div class="in-station-toilet"><strong>🚼 駅構内のおむつ交換台：あり</strong>（' +
        st.stationToilets.map(function (t) { return esc(t.name) + (t.shared ? ' 多機能トイレ' : ''); }).join(' ／ ') +
        '・駅営業時間内に利用可／改札内・外の位置は都営公式の構内図で確認）</div>';
    }

    /* 駅周辺の緊急おむつ替え・授乳スポット（通過時刻で営業中を先頭に並べ替え！） */
    var listItems = [];
    var flatDayType = getActiveSchedule().flatDayType;
    var flats = (st.flats || []).map(function (f) {
      return { flat: f, status: L.checkFlatOpenAt(f, flatDayType, passMin) };
    });
    var orderRank = { open: 0, unknown: 1, closed: 2 };
    flats.sort(function (a, b) { return orderRank[a.status.state] - orderRank[b.status.state]; });

    var openFlatCount = flats.filter(function (x) { return x.status.state === 'open'; }).length;
    var closedFlatCount = flats.length - openFlatCount;

    flats.slice(0, 6).forEach(function (x) {
      var f = x.flat;
      var stTag = x.status.state === 'open'
        ? '<span class="tag tag-ok">' + esc(x.status.label) + '</span>'
        : (x.status.state === 'closed'
          ? '<span class="tag tag-muted">' + esc(x.status.label) + '</span>'
          : '<span class="tag tag-info">' + esc(x.status.label) + '</span>');
      listItems.push('<li>' + stTag + ' <strong>' + esc(f.name) + '</strong> ' +
        (f.lock ? '<span class="tag tag-info">施錠できる個室</span> ' : '') +
        '<br><small>東京都の授乳・おむつ替え施設（赤ちゃん・ふらっと） ／ ' + esc(f.days) + ' ' + esc(f.hours) + '（' + esc(f.addr) + '）</small></li>');
    });
    (st.toilets || []).slice(0, 5).forEach(function (t) {
      var who = [];
      if (t.shared) who.push('共用・多機能トイレにおむつ台');
      if (t.male) who.push('男性用おむつ台');
      if (t.female) who.push('女性用おむつ台');
      if (t.bChair) who.push('ベビーチェア');
      listItems.push('<li><span class="tag tag-real">周辺トイレ</span> <strong>' + esc(t.name) + '</strong>（駅約' + t.distM + 'm） ' +
        '<small>' + esc(who.join('・') || 'おむつ交換台あり') + '</small></li>');
    });

    var emergencyHtml = '';
    if (listItems.length > 0) {
      var summaryParts = [];
      if (flats.length) {
        if (passMin != null) {
          summaryParts.push('通過時（' + L.formatMin(passMin) + '頃）に営業中の授乳・おむつ施設 ' + openFlatCount + '件' + (closedFlatCount ? '（営業時間外・要確認 ' + closedFlatCount + '件）' : ''));
        } else {
          summaryParts.push('授乳・おむつ施設 ' + flats.length + '件');
        }
      }
      if (st.toilets && st.toilets.length) {
        summaryParts.push('周辺のおむつ台付きトイレ ' + st.toilets.length + '件');
      }
      emergencyHtml = '<details class="emergency-details">' +
        '<summary>駅周辺のおむつ替え・授乳スポットを見る（' + esc(summaryParts.join(' ／ ')) + '）</summary>' +
        '<ul class="spot-list">' + listItems.join('') + '</ul>' +
      '</details>';
    }

    return '<div class="tl-step">' +
      '<div class="tl-dot' + (hasWarn ? ' is-warn' : '') + '"></div>' +
      '<div class="tl-box">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<div>' +
            '<span class="tag tag-info">' + esc(roleLabel) + '</span> ' +
            lineBadge(code, code + ' ' + st.name + '駅') +
            ' <span class="tag tag-real">地上↔ホーム EV ' + bf.evCount + '回</span>' +
          '</div>' +
          (timeLabel ? '<strong>' + esc(timeLabel) + '</strong>' : '') +
        '</div>' +
        '<div class="bf-grid">' +
          '<div class="bf-cell"><small>地上 ↔ 改札階</small><strong>' + esc(plainEvGround(bf)) + '</strong></div>' +
          '<div class="bf-cell"><small>改札階 ↔ ホーム階</small><strong>' + esc(plainEvPlatform(bf)) + '</strong></div>' +
          '<div class="bf-cell"><small>ホームと段差なし経路</small><strong>' + esc(plainOneRoute(bf)) + '</strong><small style="margin-top:2px">' + esc(plainPlatformType(bf)) + '</small></div>' +
          '<div class="bf-cell"><small>駅の問い合わせ電話</small><strong>' + esc(bf.tel || '記載なし') + '</strong><small style="margin-top:2px">多機能トイレ：' + esc(bf.toilet) + '</small></div>' +
        '</div>' +
        (hasWarn ? '<div class="alert-box alert-warn" style="margin:8px 0 0">' + bf.warnings.map(esc).join('<br>') + '</div>' : '') +
        '<div class="station-action-row">' +
          '<a class="btn btn-primary btn-sm" href="' + esc(st.officialUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(stationOfficialLinkLabel(st)) + '</a>' +
          '<button type="button" class="btn btn-outline btn-sm" data-jump-station-map="' + esc(code) + '">駅周辺の出入口を地図で見る →</button>' +
          hokoJump +
        '</div>' +
        verifiedHtml +
        (showExitEvGap ? renderExitEvGapHtml(dest, code, activeDirKey) : '') +
        renderEvGuideBlock(st, activeDirKey) +
        (osmHtml ? '<details class="osm-details"><summary>一般の地図データ（OpenStreetMap・参考）の周辺出入口を見る</summary>' + osmHtml + '</details>' : '') +
        inStationHtml +
        emergencyHtml +
      '</div>' +
    '</div>';
  }

  /* 乗換駅（調査済みの方面別エレベーター道順＋降りる側・乗る側の両側情報）を1ステップに分かりやすく表示 */
  function renderTransferDualStep(lg, passMap) {
    var stFrom = STATE.appData.stations[lg.from];
    var stTo = STATE.appData.stations[lg.to];
    var extraMin = Math.max(0, lg.dur - lg.baseMin);
    var evAssumeCnt = lg.evCount != null ? lg.evCount : 2;
    var guide = lg.guide || null;

    function sideBox(st, stepBadge) {
      if (!st) return '';
      var bf = st.bf;
      var eg = st.evGuide;
      var groundShort = (eg && eg.ground && eg.ground.length)
        ? eg.ground.map(function (g) { return g.exit; }).join('・')
        : plainEvGround(bf);
      return '<div class="xfer-side-box">' +
        '<div class="xfer-side-head">' +
          '<span class="tag tag-info">' + esc(stepBadge) + '</span> ' +
          lineBadge(st.code, st.code + ' ' + st.name + '駅') +
        '</div>' +
        '<div style="font-size:0.86rem;line-height:1.55">' +
          '<div><strong>地上EV出口：</strong>' + esc(groundShort) + '</div>' +
          '<div><strong>改札↔ホーム：</strong>' + esc(plainEvPlatform(bf)) + '</div>' +
          '<div><strong>ホーム：</strong>' + esc(plainPlatformType(bf)) + '</div>' +
          '<div><strong>駅の電話：</strong>' + esc(bf.tel || '記載なし') + '</div>' +
          '<div><strong>おむつ交換台：</strong>' + (st.stationToilets && st.stationToilets.length ? '駅構内にあり（多機能トイレ）' : '多機能トイレ：' + esc(bf.toilet)) + '</div>' +
        '</div>' +
        '<div class="station-action-row" style="margin-top:8px">' +
          '<a class="btn btn-primary btn-sm" href="' + esc(st.officialUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(stationOfficialLinkLabel(st)) + '</a>' +
          '<button type="button" class="btn btn-outline btn-sm" data-jump-station-map="' + esc(st.code) + '">出入口を地図で見る →</button>' +
        '</div>' +
      '</div>';
    }

    var isDanger = !!lg.evOnlyUnconfirmed;
    var warnCls = (lg.ground || isDanger || lg.needsStaff || lg.stepFreeUnconfirmed) ? ' is-warn' : '';
    var sameUrl = stFrom && stTo && stFrom.officialUrl === stTo.officialUrl && stFrom.officialUrlVerified;
    var boxStyle = isDanger
      ? 'background:#FEF2F2;border-color:#EF4444'
      : 'background:#FFFBF5;border-color:#FDBA74';

    var timeCalcExplain = '乗換想定 ' + lg.dur + '分 ＝ 徒歩目安 ' + lg.baseMin + '分 ＋ 乗換エレベーター仮定 ' + extraMin + '分（この方面は調査結果にもとづき計' + evAssumeCnt + '回で試算／待ち時間・乗換分の実測はなし）';

    return '<div class="tl-step">' +
      '<div class="tl-dot' + warnCls + '"></div>' +
      '<div class="tl-box" style="' + boxStyle + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<div>' +
            '<span class="tag ' + (isDanger ? 'tag-danger' : 'tag-warn') + '">乗り換え</span> ' +
            '<strong>' + esc(lg.note) + '</strong>' +
          '</div>' +
          '<strong>' + L.formatMin(lg.dep) + ' 〜 ' + L.formatMin(lg.arr) + '頃（想定 ' + lg.dur + '分）</strong>' +
        '</div>' +
        '<div style="margin-top:5px;font-size:0.86rem;color:#78350F">' + esc(timeCalcExplain) + '</div>' +
        (guide ? renderTransferGuideStepsHtml(guide) : '') +
        '<div class="xfer-dual-grid">' +
          sideBox(stFrom, '① 降りる側') +
          sideBox(stTo, '② 次に乗る側') +
        '</div>' +
        (sameUrl ? '<div style="margin-top:6px;font-size:0.84rem;color:#486581">※両路線とも同じ都営公式の駅構内図ページで確認できます。</div>' : '') +
      '</div>' +
    '</div>';
  }

  function renderDestBoxStep(dest, roleTag) {
    var condText = dest.details['利用条件'] ? dest.details['利用条件'].v : '';
    var closedText = dest.details['休館改装'] ? dest.details['休館改装'].v : '';
    var resText = dest.details['予約'] ? dest.details['予約'].v : '';
    var fcText = dest.details['フードコート'] ? dest.details['フードコート'].v : '';
    var diningText = dest.details['食事'] ? dest.details['食事'].v : '';
    var alerts = [];
    var closedCheck = L.checkDestClosedOnDate(dest, STATE.selectedDate);
    if (closedCheck.closed) alerts.push('<span class="tag tag-danger">⚠ ' + esc(closedCheck.label) + '</span>');
    var rrTag = residentBadgeHtml(dest);
    if (rrTag) alerts.push(rrTag);
    if (dest.badges.ageRestrictUnder2) alerts.push('<span class="tag tag-danger">⚠ 遊び場は2歳以下のみ入場不可</span>');
    var resTag = reservationBadgeHtml(dest);
    if (resTag) alerts.push(resTag);
    if (dest.badges.strollerFold) alerts.push('<span class="tag tag-warn">ベビーカー畳み・預けあり（抱っこ紐推奨）</span>');
    if (dest.badges.reentryLimit) alerts.push('<span class="tag tag-warn">再入館条件あり</span>');
    var maTag = maleAccessBadgeHtml(dest);
    if (maTag) alerts.push(maTag);
    else alerts.push('<span class="tag tag-muted">パパが授乳室に入れるかは未確認</span>');
    var hwTag = hotWaterBadgeHtml(dest, getActiveSchedule().facilitySvc);
    if (hwTag) alerts.push(hwTag);

    var mealHtml = '';
    if (fcText && fcText !== '確認できない') mealHtml += '<div><span class="tag tag-fc">フードコート</span> ' + esc(cleanDisplayText(fcText)) + '</div>';
    mealHtml += '<div>' + formatDetailVal(diningText, '食事') + '</div>';

    return '<div class="tl-step">' +
      '<div class="tl-dot is-dest"></div>' +
      '<div class="tl-box">' +
        '<div><span class="tag tag-ok">' + esc(roleTag) + '</span> <strong>' + esc(dest.name) + '</strong>（' + esc(dest.addr) + '）</div>' +
        (alerts.length ? '<div class="badge-row" style="margin-top:6px">' + alerts.join('') + '</div>' : '') +
        '<div class="bf-grid">' +
          '<div class="bf-cell"><small>おむつ替え</small><strong>' + formatDetailVal(dest.details['おむつ替え'] && dest.details['おむつ替え'].v, 'おむつ替え') + '</strong></div>' +
          '<div class="bf-cell"><small>授乳・ミルク</small><strong>' + formatDetailVal(dest.details['授乳'] && dest.details['授乳'].v, '授乳') + '</strong></div>' +
          '<div class="bf-cell"><small>食事・フードコート</small><strong>' + mealHtml + '</strong></div>' +
          '<div class="bf-cell"><small>館内エレベーター</small><strong>' + formatDetailVal(dest.details['エレベーター'] && dest.details['エレベーター'].v, 'エレベーター') + '</strong></div>' +
          '<div class="bf-cell"><small>開館日時・休館日</small><strong>' + formatDetailVal(dest.details['開館日時'] && dest.details['開館日時'].v) + '</strong>' +
            '<div style="margin-top:3px;font-size:0.84rem;color:#78350F"><strong>休館:</strong> ' + formatDetailVal(closedText) + '</div>' +
          '</div>' +
          '<div class="bf-cell"><small>予約・整理券・利用条件</small><strong>' + formatDetailVal(resText) + '</strong>' +
            (condText && condText !== '確認できない' ? '<div style="margin-top:3px;font-size:0.84rem;color:#486581">' + esc(cleanDisplayText(condText)) + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function renderLastMileLeg(lm, dest, isReturn) {
    var lmText = '';
    if (lm.mode === 'walk') {
      var stCodeForGap = dest && dest.exitEvGaps && dest.stations.filter(function (sc) { return !!dest.exitEvGaps[sc]; })[0];
      lmText = (isReturn ? '目的地から駅まで徒歩' : '駅から目的地まで徒歩') +
        '（公式案内 ' + lm.officialWalkMin + '分）→ ベビーカー目安 <strong>' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '</strong>' +
        (stCodeForGap ? '<div style="margin-top:4px;font-size:0.84rem;color:#9A3412">※公式の徒歩分数は ' + esc(dest.exitEvGaps[stCodeForGap].officialExits.join('・')) + '出口基準です。エレベーター出口（' + esc(dest.exitEvGaps[stCodeForGap].evExits.join('・')) + '）からの歩く時間はデータに無いため変わる可能性があります。</div>' : '');
    } else if (lm.mode === 'toei_bus') {
      lmText = '<strong>' + esc(lm.label) + '</strong>（' + esc(lm.busScheduleLabel || '') + '）：乗車目安 ' + lm.busRideMin + '分（この時間帯 約' + lm.tripsPerHour + '本/時）→ 待ち込みベビーカー目安 <strong>' + L.formatMinRange(lm.strollerAvg, lm.strollerSlow) + '（計算基準 ' + lm.strollerTyp + '分）</strong>' +
        (lm.busPartialMissing && lm.busPartialMissing.length ? '<div style="margin-top:4px;font-size:0.85rem;color:#92400E"><strong>※この日は ' + esc(lm.busPartialMissing.join('・')) + ' の便が元GTFSデータに未収録のため、実便データのある系統のみで計算しています。</strong></div>' : '') +
        (lm.walkAfterUnknown ? '<div style="margin-top:4px;font-size:0.85rem;color:#92400E"><strong>※停留所から施設までの徒歩時間は公式案内に無いため含まれていません。</strong></div>' : '') +
        '<div style="margin-top:4px;font-size:0.84rem;color:#486581;line-height:1.55">' +
        '※都営バスは車内のベルトで固定すれば子どもを乗せたまま乗車できます（混雑時などの1本見送り幅込み）。' +
        '先に車いすやベビーカーが固定されている時はたたむか次のバスを利用します。幅が広くてたたまないと乗れないもの、ベルトやストッパーの無いもの、混雑で通れない時も折りたたみが必要です（' +
        '<a href="https://www.kotsu.metro.tokyo.jp/bus/kanren/babycar.html" target="_blank" rel="noopener noreferrer">東京都交通局の案内 ↗</a>' +
        '）。のりば位置は現地案内・都営バス公式でご確認ください。</div>';
    } else if (lm.mode === 'toei_bus_missing') {
      lmText = '<strong>' + esc(lm.label) + '</strong>：<span style="color:#B91C1C;font-weight:700">' + esc(lm.busScheduleLabel || '元GTFSデータにこの日の便が未収録のため計算できません') + '</span>' +
        '<div style="margin-top:4px;font-size:0.84rem;color:#486581">当日の運行時刻は都営バス公式案内でご確認ください。</div>';
    } else {
      lmText = esc(lm.label) + (dest && dest.routeText ? '<br>公式の行き方案内：' + esc(cleanDisplayText(dest.routeText)) : '');
    }
    return '<div class="tl-leg" style="border-left-color:#00825C">' + lmText + '</div>';
  }

  function renderTimeline(res, dest, activeTrip, activeMeta) {
    var html = '';
    var rep = activeTrip || res.representative;
    var stations = STATE.appData.stations;
    var lm = res.breakdown.lastMile;
    var passMap = (activeMeta && activeMeta.stationPassMin) || res.stationPassMin || {};
    var destExitInfo = (dest && (dest.exitGuideText || dest.routeText)) ? {
      text: dest.exitGuideText || dest.routeText,
      status: dest.badges.exitInfoStatus || 'route_only',
      needsOther: !!dest.needsOtherTransit
    } : null;

    /* 帰りの場合は「目的地 → バス/徒歩 → 乗車駅 → 地下鉄 → 自宅最寄り駅」の正しい時系列順で描画！ */
    if (res.isReturn && dest) {
      html += renderDestBoxStep(dest, '出発（目的地）');
      html += renderLastMileLeg(lm, dest, true);
    }

    var rideLegsTl = (rep.legs || []).filter(function (lg) { return lg.type === 'ride'; });
    var firstRideTl = rideLegsTl.length ? rideLegsTl[0] : null;
    var lastRideTl = rideLegsTl.length ? rideLegsTl[rideLegsTl.length - 1] : null;
    var boardDirKey = firstRideTl ? L.resolveRideDirKey(firstRideTl) : '';
    var alightDirKey = lastRideTl ? L.resolveRideDirKey(lastRideTl) : '';

    /* 乗車駅 */
    var firstDep = rep.legs.length ? (L.formatMin(rep.legs[0].dep) + '発の電車に乗る試算') : '';
    html += renderStationCardStep(
      res.fromCode,
      res.isReturn ? '乗る駅（目的地最寄り）' : '出発駅',
      firstDep,
      passMap[res.fromCode],
      res.isReturn ? destExitInfo : null,
      dest,
      res.isReturn,
      boardDirKey
    );

    /* 乗車・乗換レグ（乗換時は降りる側＋次に乗る側の両方を表示！） */
    rep.legs.forEach(function (lg) {
      if (lg.type === 'ride') {
        var lnColor = LINE_COLOR[lg.line] || '#00669E';
        var lnName = LINE_NAME[lg.line] || lg.line;
        var stopTxt = lg.skippedStops > 0
          ? ('停車 ' + lg.stopsCount + '駅／途中' + lg.skippedStops + '駅通過')
          : (lg.stopsCount + '駅');
        html += '<div class="tl-leg" style="border-left-color:' + lnColor + '">' +
          '<strong>都営' + esc(lnName) + '</strong>' + (lg.headsign ? '（' + esc(lg.headsign) + '行）' : '') +
          '：' + esc(stations[lg.from].name) + ' ' + L.formatMin(lg.dep) + '発 → ' +
          esc(stations[lg.to].name) + ' ' + L.formatMin(lg.arr) + '着' +
          ' <strong>（乗車 ' + (lg.arr - lg.dep) + '分・' + esc(stopTxt) + '）</strong>' +
        '</div>';
      } else if (lg.type === 'transfer') {
        if (lg.sameStation) {
          html += '<div class="tl-leg" style="border-left-color:#D55E00;background:#FFF8F1">' +
            '<strong>乗り換え（' + esc(lg.note) + '）</strong>：' + L.formatMin(lg.dep) + ' 〜 ' + L.formatMin(lg.arr) + '（' + lg.dur + '分）' +
          '</div>';
        } else {
          html += renderTransferDualStep(lg, passMap);
        }
      }
    });

    /* 降車駅 */
    var endCode = rep.to || res.toCode;
    if (endCode !== res.fromCode) {
      var lastArr = rep.legs.length ? (L.formatMin(rep.legs[rep.legs.length - 1].arr) + '着') : '';
      html += renderStationCardStep(
        endCode,
        res.isReturn ? '到着駅（自宅最寄り）' : '降りる駅（目的地最寄り）',
        lastArr,
        passMap[endCode],
        res.isReturn ? null : destExitInfo,
        dest,
        !res.isReturn,
        alightDirKey
      );
    }

    /* 行きの場合は最後に「徒歩/バス → 目的地」 */
    if (!res.isReturn && dest) {
      html += renderLastMileLeg(lm, dest, false);
      html += renderDestBoxStep(dest, '到着（目的地）');
    }

    return html;
  }

  function jumpToStationMap(code) {
    STATE.mapStationCode = code;
    if ($('map-station-select')) $('map-station-select').value = code;
    setMapMode('station');
    switchStep('map');
  }

  function jumpToHokonaviArea(areaKey, presetId) {
    STATE.hokoArea = areaKey;
    var area = STATE.hokonavi && STATE.hokonavi.areas[areaKey];
    if (area && area.presets.length) {
      var matched = presetId && area.presets.some(function (p) { return p.id === presetId; });
      STATE.hokoPresetId = matched ? presetId : area.presets[0].id;
    }
    Array.prototype.forEach.call($('hoko-area-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-area') === areaKey));
    });
    setMapMode('hokonavi');
    switchStep('map');
  }

  /* ---------- STEP 3: 駅周辺・ほこナビ・全体マップ (MapLibre GL JS) ---------- */
  function ensureMapInitialized() {
    if (STATE.map || typeof maplibregl === 'undefined') return;
    var st0 = STATE.appData && STATE.appData.stations[STATE.mapStationCode];
    STATE.map = new maplibregl.Map({
      container: 'map-canvas',
      style: {
        version: 8,
        sources: {
          gsi: {
            type: 'raster',
            tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
            tileSize: 256,
            attribution: '国土地理院 地理院タイル'
          }
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#EDF2F7' } },
          { id: 'gsi-tiles', type: 'raster', source: 'gsi', paint: { 'raster-opacity': 0.88 } }
        ]
      },
      center: st0 ? [st0.lon, st0.lat] : [139.6990, 35.6902],
      zoom: 16
    });
    STATE.map.addControl(new maplibregl.NavigationControl(), 'top-right');
    STATE.popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: '240px' });

    STATE.map.on('load', function () {
      STATE.mapReady = true;
      renderMapView();
    });
  }

  function clearCustomLayers() {
    if (!STATE.map || !STATE.mapReady) return;
    var style = STATE.map.getStyle();
    if (!style) return;
    style.layers.forEach(function (ly) {
      if (ly.id.indexOf('kd-') === 0 && STATE.map.getLayer(ly.id)) {
        STATE.map.removeLayer(ly.id);
      }
    });
    Object.keys(style.sources).forEach(function (src) {
      if (src.indexOf('kd-') === 0 && STATE.map.getSource(src)) {
        STATE.map.removeSource(src);
      }
    });
  }

  function renderMapRouteStationChips() {
    var box = $('map-route-station-chips');
    if (!box || !STATE.appData) return;
    var codes = STATE.lastRouteStations.length ? STATE.lastRouteStations : [STATE.origin];
    if (codes.indexOf(STATE.origin) < 0) codes = [STATE.origin].concat(codes);
    box.innerHTML = '<span class="shortcut-lbl">ルート上の駅:</span>' + codes.map(function (c) {
      var st = STATE.appData.stations[c];
      if (!st) return '';
      var on = c === STATE.mapStationCode ? ' is-active' : '';
      return '<button type="button" class="chip-mini' + on + '" data-map-st="' + esc(c) + '">' + esc(c + ' ' + st.name) + '</button>';
    }).join('');
    box.querySelectorAll('[data-map-st]').forEach(function (b) {
      b.addEventListener('click', function () {
        STATE.mapStationCode = b.getAttribute('data-map-st');
        $('map-station-select').value = STATE.mapStationCode;
        renderMapRouteStationChips();
        renderMapView();
      });
    });
  }

  function renderHokoPresets() {
    if (!STATE.hokonavi) return;
    var area = STATE.hokonavi.areas[STATE.hokoArea];
    if (!area) return;
    $('hoko-presets').innerHTML = area.presets.map(function (p) {
      var on = p.id === STATE.hokoPresetId;
      return '<button type="button" class="hoko-preset-btn' + (on ? ' is-active' : '') + '" data-preset="' + esc(p.id) + '">' + esc(p.label) + '</button>';
    }).join('');
    $('hoko-presets').querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () {
        STATE.hokoPresetId = b.getAttribute('data-preset');
        renderHokoPresets();
        renderMapView();
      });
    });
  }

  function renderMapView() {
    if (!STATE.appData || !STATE.hokonavi) return;
    if (STATE.mapMode === 'station') renderStationAccessMap();
    else if (STATE.mapMode === 'hokonavi') renderHokonaviMap();
    else renderOverviewMap();
  }

  function renderStationAccessMap() {
    var st = STATE.appData.stations[STATE.mapStationCode];
    if (!st) return;
    var bf = st.bf;
    var oa = st.osmAccess || { evCount: 0, wheelYesCount: 0, hasAccessible: false, items: [] };

    var listHtml = '';
    if (oa.items.length) {
      listHtml = '<ul class="spot-list">' + oa.items.slice(0, 12).map(function (it) {
        var tag = it.kind === 'ev'
          ? '<span class="tag tag-obs">エレベーター</span>'
          : (it.wheelchair === 'yes' ? '<span class="tag tag-ok">車いす通行可</span>' : '<span class="tag tag-muted">出入口</span>');
        var title = L.formatExitTitle(it) + (it.mixedStair ? '（階段口併設）' : '');
        var dirTxt = it.dir ? ('駅の' + it.dir + ' ') : '';
        var lvJa = L.formatOsmLevel(it.level);
        return '<li>' + tag + ' <strong>' + esc(title) + '</strong>（' + esc(dirTxt) + '約' + it.distM + 'm）' +
          (lvJa ? ' <small>' + esc(lvJa) + '</small>' : '') +
          (it.note ? '<br><small style="color:#B25000">' + esc(it.note) + '</small>' : '') +
        '</li>';
      }).join('') + '</ul>';
    } else {
      listHtml = '<p class="sub-desc">この駅の周辺200mには、一般の地図データ（OpenStreetMap）にエレベーター・出入口の点データが登録されていません。上の「この駅のエレベーター案内」と都営公式ページ（構内図）でご確認ください。</p>';
    }

    /* この駅が都営4路線間の乗換駅（9組のいずれか）なら、方面別のエレベーター乗換道順も併せて表示 */
    var xferCardsHtml = '';
    var relatedXfers = (STATE.appData.transfers || []).filter(function (t) {
      return t.a === st.code || t.b === st.code;
    });
    if (relatedXfers.length) {
      xferCardsHtml = relatedXfers.map(function (t) {
        return '<div class="card map-xfer-card">' +
          '<h3 style="margin:0 0 4px">エレベーター乗換の道順：' + esc(t.note) + '</h3>' +
          '<p class="sub-desc">公開資料の調査結果（現地未確認）。方面によって道順やエレベーター回数が変わります。</p>' +
          (t.routes || []).map(function (rt) {
            return '<details class="map-xfer-route">' +
              '<summary style="cursor:pointer;font-weight:700">' + esc(rt.dirLabel) + '（EV ' + rt.evCount + '回' +
                (rt.evOnlyUnconfirmed ? '・⚠EVのみ未確認' : '') +
                (rt.ground === 'yes' ? '・地上移動' : '') +
                (rt.outsideGate === 'yes' ? '・改札外' : '') + '）</summary>' +
              renderTransferGuideStepsHtml(rt) +
            '</details>';
          }).join('') +
        '</div>';
      }).join('');
    }

    $('map-side-info').innerHTML = '<div class="card">' +
      '<div>' + lineBadge(st.code, st.code + ' ' + st.name + '駅') + ' <span class="tag tag-real">地上↔ホーム EV ' + bf.evCount + '回</span></div>' +
      (bf.warnings && bf.warnings.length ? '<div class="alert-box alert-warn" style="margin:8px 0 0">' + bf.warnings.map(esc).join('<br>') + '</div>' : '') +
      '<div style="margin-top:10px">' +
        '<a class="btn btn-primary btn-sm" href="' + esc(st.officialUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(stationOfficialLinkLabel(st)) + '</a>' +
      '</div>' +
      renderEvGuideBlock(st) +
    '</div>' +
    xferCardsHtml +
    '<div class="card"><h3 style="margin:0 0 8px">駅周辺200mの出入口・エレベーター（一般地図・参考）</h3>' + listHtml +
      '<p class="osm-disclaimer" style="margin-top:8px">※紫・緑のピンは一般の地図データ（OpenStreetMap・2026年12月時点）による参考位置です。他社線やビルのエレベーター・エスカレーターのみの出口が混ざることがあるため、必ず' + esc(stationOfficialHint(st)) + 'や上のエレベーター案内と併せて確かめてください。</p>' +
    '</div>';

    $('map-legend-box').innerHTML =
      '<span class="ml-item"><span class="ml-dot" style="background:#00669E"></span>都営駅</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#7C3AED"></span>エレベーター(参考' + (oa.evCount ? '' : '・この駅は未登録') + ')</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#009E73"></span>車いす可の出入口(参考)</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#64748B"></span>階段等・他出入口(参考)</span>';

    if (!STATE.map || !STATE.mapReady) return;
    clearCustomLayers();

    /* 出入口・エレベーター点群 */
    var feats = oa.items.map(function (it) {
      var kindCol = it.kind === 'ev' ? '#7C3AED' : (it.wheelchair === 'yes' ? '#009E73' : '#64748B');
      var kindLbl = it.kind === 'ev' ? 'エレベーター（参考）' : (it.wheelchair === 'yes' ? '車いす通行可と登録された出入口（参考）' : '階段のみ・その他出入口（参考）');
      var title = L.formatExitTitle(it);
      var lvJa = L.formatOsmLevel(it.level);
      var dirTxt = it.dir ? ('駅の' + it.dir + ' ') : '';
      return {
        type: 'Feature',
        properties: { title: title, kindLbl: kindLbl, distM: it.distM, dirTxt: dirTxt, levelJa: lvJa, note: it.note, color: kindCol, big: (it.kind === 'ev' || it.wheelchair === 'yes') ? 1 : 0 },
        geometry: { type: 'Point', coordinates: [it.lon, it.lat] }
      };
    });
    STATE.map.addSource('kd-st-osm', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
    STATE.map.addLayer({
      id: 'kd-st-osm-pts', type: 'circle', source: 'kd-st-osm',
      paint: {
        'circle-radius': ['case', ['==', ['get', 'big'], 1], 8.5, 5.5],
        'circle-color': ['get', 'color'],
        'circle-stroke-color': '#FFFFFF',
        'circle-stroke-width': 2
      }
    });

    /* 駅中心ピン */
    STATE.map.addSource('kd-st-center', {
      type: 'geojson',
      data: { type: 'Feature', properties: { name: st.code + ' ' + st.name + '駅' }, geometry: { type: 'Point', coordinates: [st.lon, st.lat] } }
    });
    STATE.map.addLayer({
      id: 'kd-st-center-pt', type: 'circle', source: 'kd-st-center',
      paint: { 'circle-radius': 10, 'circle-color': LINE_COLOR[st.line] || '#00669E', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 3 }
    });

    if (!STATE.mapBoundLayers['kd-st-osm-pts']) {
      STATE.mapBoundLayers['kd-st-osm-pts'] = true;
      STATE.map.on('click', 'kd-st-osm-pts', function (ev) {
        var p = ev.features[0].properties;
        STATE.map.easeTo({ center: ev.lngLat, duration: 220 });
        STATE.popup.setLngLat(ev.lngLat).setHTML(
          '<strong>' + esc(p.title) + '</strong><br>' +
          esc(p.kindLbl) + '（' + esc(p.dirTxt || '') + '約' + esc(p.distM) + 'm）' +
          (p.levelJa ? '<br>階: ' + esc(p.levelJa) : '') +
          (p.note ? '<br><span style="color:#B25000">' + esc(p.note) + '</span>' : '') +
          '<br><small>出典: OpenStreetMap (ODbL)／公式構内図で要確認</small>'
        ).addTo(STATE.map);
      });
    }

    STATE.map.flyTo({ center: [st.lon, st.lat], zoom: 16.8, duration: 400 });
  }

  function renderHokonaviMap() {
    var area = STATE.hokonavi.areas[STATE.hokoArea];
    var preset = area.presets.filter(function (p) { return p.id === STATE.hokoPresetId; })[0] || area.presets[0];
    var cmp = L.findHokonaviComparison(area, preset.from, preset.to);

    var sideHtml = '<div class="card">' +
      '<span class="tag tag-real">国交省の歩道・段差データ（ほこナビ）</span> ' +
      '<span class="tag tag-obs">ベビーカー歩行速度</span>' +
      '<h3 style="margin:8px 0 4px">' + esc(preset.label) + '</h3>' +
      '<p class="sub-desc">' + esc(area.sourceTitle) + '（調査時点: ' + esc(area.sourceDate) + '）</p>';

    if (cmp) {
      sideHtml += '<div class="breakdown-grid" style="margin-top:12px">';
      if (cmp.normal.stairs === 0 && cmp.stepfree) {
        sideHtml += '<div class="bd-item" style="border-left:4px solid #0072B2">' +
          '<small>ベビーカー推奨ルート（青実線・階段なし）</small>' +
          '<strong>最短ルートに階段はありません（' + cmp.stepfree.distM + 'm・階段0）</strong>' +
          '<small>ベビーカー目安 約' + L.formatMinRange(cmp.stepfree.walk.strollerAvg, cmp.stepfree.walk.strollerSlow) + '（大人目安 約' + cmp.normal.walk.adult + '分）</small>' +
        '</div>';
      } else {
        sideHtml += '<div class="bd-item" style="border-left:4px solid #D55E00">' +
          '<small>階段を通る最短ルート（オレンジ破線）</small>' +
          '<strong>' + cmp.normal.distM + 'm（階段 ' + cmp.normal.stairs + 'か所）</strong>' +
          '<small>大人目安 約' + cmp.normal.walk.adult + '分</small>' +
        '</div>';
        if (cmp.stepfree) {
          sideHtml += '<div class="bd-item" style="border-left:4px solid #0072B2">' +
            '<small>階段を避けるベビーカー推奨（青実線）</small>' +
            '<strong>' + cmp.stepfree.distM + 'm（迂回 +' + cmp.extraDetourM + 'm・階段0）</strong>' +
            '<small>ベビーカー目安 約' + L.formatMinRange(cmp.stepfree.walk.strollerAvg, cmp.stepfree.walk.strollerSlow) + '</small>' +
          '</div>';
        } else {
          sideHtml += '<div class="bd-item" style="border-left:4px solid #B91C1C;background:#FEF2F2">' +
            '<small>階段を避けるルート（データ上の検証結果）</small>' +
            '<strong>階段を除くと経路が途切れます</strong>' +
            '<small>立体構造・地下通路のエレベーター経路がデータ未整備または現地で迂回確認が必要な区間です</small>' +
          '</div>';
        }
      }
      sideHtml += '</div>';
      var diffExplain = (preset.id === 'un-1')
        ? ' 施設の公式案内は「西園弁天門まで徒歩10分（約800m相当）」のため、歩道データ上の実測距離（' + cmp.normal.distM + 'm）から計算するこの地図の方が診断画面の目安（13〜17分）より長めに出ます。'
        : '';
      sideHtml += '<p class="sub-desc" style="margin-top:10px">※駅の代表点から最寄りの歩道までの直線距離（計' + (cmp.snapM[0] + cmp.snapM[1]) + 'm）を含みます。駅構内のホーム〜改札は含みません。' + esc(diffExplain) + '</p>';
    }
    sideHtml += '</div>';

    sideHtml += '<div class="card">' +
      '<h3 style="margin:0 0 8px">このエリアの収録データ</h3>' +
      '<ul class="spot-list">' +
        '<li><strong>歩道データ（国交省 ほこナビ）：</strong>' + area.stats.total.toLocaleString('ja-JP') + '区間（総延長 ' + area.stats.totalM.toLocaleString('ja-JP') + 'm ／ 階段 ' + area.stats.stairs + 'か所・エレベーター ' + area.stats.elevators + 'か所・スロープ ' + area.stats.slopes + 'か所）</li>' +
        '<li><strong>一般地図エレベーター（参考）：</strong>' + area.osmElevators.length + 'か所（© OpenStreetMap contributors, ODbL）</li>' +
        '<li><strong>おむつ交換台付きトイレ：</strong>' + area.toilets.length + '施設</li>' +
      '</ul>' +
    '</div>';

    $('map-side-info').innerHTML = sideHtml;

    $('map-legend-box').innerHTML =
      '<span class="ml-item"><span class="ml-line" style="background:#0072B2"></span>階段回避ルート</span>' +
      '<span class="ml-item"><span class="ml-line" style="background:#D55E00;border-top:2px dashed #D55E00;height:0"></span>階段あり最短</span>' +
      '<span class="ml-item"><span class="ml-line" style="background:#E11D48"></span>階段</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#7C3AED"></span>エレベーター(参考)</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#009E73"></span>おむつ替えトイレ</span>';

    if (!STATE.map || !STATE.mapReady) return;
    clearCustomLayers();

    if (STATE.showHokoNet) {
      var netFeats = area.links.map(function (lk) {
        return {
          type: 'Feature',
          properties: { rt: lk[3] },
          geometry: { type: 'LineString', coordinates: [area.nodes[lk[0]], area.nodes[lk[1]]] }
        };
      });
      STATE.map.addSource('kd-net', { type: 'geojson', data: { type: 'FeatureCollection', features: netFeats } });
      STATE.map.addLayer({
        id: 'kd-net-walk', type: 'line', source: 'kd-net',
        filter: ['!', ['in', ['get', 'rt'], ['literal', [4, 6, 7]]]],
        paint: { 'line-color': '#94A3B8', 'line-width': 1.5, 'line-opacity': 0.55 }
      });
      STATE.map.addLayer({
        id: 'kd-net-stairs', type: 'line', source: 'kd-net',
        filter: ['==', ['get', 'rt'], 6],
        paint: { 'line-color': '#E11D48', 'line-width': 3, 'line-opacity': 0.85 }
      });
      STATE.map.addLayer({
        id: 'kd-net-evslope', type: 'line', source: 'kd-net',
        filter: ['in', ['get', 'rt'], ['literal', [4, 7]]],
        paint: { 'line-color': '#059669', 'line-width': 4, 'line-opacity': 0.9 }
      });
    }

    if (cmp && cmp.normal) {
      STATE.map.addSource('kd-route-normal', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: cmp.normal.coords } }
      });
      STATE.map.addLayer({
        id: 'kd-route-normal', type: 'line', source: 'kd-route-normal',
        paint: { 'line-color': '#D55E00', 'line-width': 5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.95 }
      });
    }
    if (cmp && cmp.stepfree) {
      STATE.map.addSource('kd-route-sf', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: cmp.stepfree.coords } }
      });
      STATE.map.addLayer({
        id: 'kd-route-sf', type: 'line', source: 'kd-route-sf',
        paint: { 'line-color': '#0072B2', 'line-width': 5.5, 'line-opacity': 0.92 }
      });
    }

    if (STATE.showHokoOsm) {
      var osmFeats = area.osmElevators.map(function (e) {
        return {
          type: 'Feature',
          properties: { name: e.name || e.ref || 'エレベーター（地図投稿・参考）', level: e.level, note: e.note },
          geometry: { type: 'Point', coordinates: [e.lon, e.lat] }
        };
      });
      STATE.map.addSource('kd-osm', { type: 'geojson', data: { type: 'FeatureCollection', features: osmFeats } });
      STATE.map.addLayer({
        id: 'kd-osm-pts', type: 'circle', source: 'kd-osm',
        paint: { 'circle-radius': 6, 'circle-color': '#7C3AED', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 }
      });
      if (!STATE.mapBoundLayers['kd-osm-pts']) {
        STATE.mapBoundLayers['kd-osm-pts'] = true;
        STATE.map.on('click', 'kd-osm-pts', function (ev) {
          var p = ev.features[0].properties;
          var lvJa = L.formatOsmLevel(p.level);
          STATE.map.easeTo({ center: ev.lngLat, duration: 220 });
          STATE.popup.setLngLat(ev.lngLat).setHTML(
            '<strong>' + esc(p.name) + '</strong><br>' +
            (lvJa ? '階: ' + esc(lvJa) + '<br>' : '') +
            (p.note ? esc(p.note) + '<br>' : '') +
            '<small>出典: OpenStreetMap (ODbL)</small>'
          ).addTo(STATE.map);
        });
      }
    }

    if (STATE.showHokoToilet) {
      var tFeats = area.toilets.map(function (t) {
        return {
          type: 'Feature',
          properties: {
            name: t.name,
            info: [t.shared ? '共用・多機能おむつ台' : '', t.male ? '男性用おむつ台' : '', t.female ? '女性用おむつ台' : '', t.bChair ? 'ベビーチェア' : ''].filter(Boolean).join('・')
          },
          geometry: { type: 'Point', coordinates: [t.lon, t.lat] }
        };
      });
      STATE.map.addSource('kd-toilets', { type: 'geojson', data: { type: 'FeatureCollection', features: tFeats } });
      STATE.map.addLayer({
        id: 'kd-toilet-pts', type: 'circle', source: 'kd-toilets',
        paint: { 'circle-radius': 5.5, 'circle-color': '#009E73', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 1.8 }
      });
      if (!STATE.mapBoundLayers['kd-toilet-pts']) {
        STATE.mapBoundLayers['kd-toilet-pts'] = true;
        STATE.map.on('click', 'kd-toilet-pts', function (ev) {
          var p = ev.features[0].properties;
          STATE.map.easeTo({ center: ev.lngLat, duration: 220 });
          STATE.popup.setLngLat(ev.lngLat).setHTML(
            '<strong>' + esc(p.name) + '</strong><br>' + esc(p.info || 'おむつ交換台あり') +
            '<br><small>出典: 国土交通省 ほこナビ バリアフリートイレ</small>'
          ).addTo(STATE.map);
        });
      }
    }

    var poiFeats = [cmp.from, cmp.to].map(function (p, i) {
      return {
        type: 'Feature',
        properties: { label: (i === 0 ? '出発: ' : '到着: ') + p.label, isStart: i === 0 ? 1 : 0 },
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] }
      };
    });
    STATE.map.addSource('kd-pois', { type: 'geojson', data: { type: 'FeatureCollection', features: poiFeats } });
    STATE.map.addLayer({
      id: 'kd-poi-pts', type: 'circle', source: 'kd-pois',
      paint: {
        'circle-radius': 9,
        'circle-color': ['case', ['==', ['get', 'isStart'], 1], '#004E7A', '#00825C'],
        'circle-stroke-color': '#FFFFFF',
        'circle-stroke-width': 3
      }
    });

    if (cmp && cmp.normal && cmp.normal.coords.length >= 2) {
      var b = new maplibregl.LngLatBounds();
      cmp.normal.coords.forEach(function (c) { b.extend(c); });
      if (cmp.stepfree) cmp.stepfree.coords.forEach(function (c) { b.extend(c); });
      STATE.map.fitBounds(b, { padding: 70, maxZoom: 16.2, duration: 400 });
    } else {
      STATE.map.flyTo({ center: area.center, zoom: area.zoom, duration: 400 });
    }
  }

  function renderOverviewMap() {
    $('map-side-info').innerHTML = '<div class="card">' +
      '<h3 style="margin:0 0 8px">都営4路線＆全79施設マップ</h3>' +
      '<p class="sub-desc">地図上のピンをクリックすると施設や駅の概要・移動診断ボタンが表示されます。</p>' +
      '<ul class="spot-list" style="margin-top:10px">' +
        '<li><strong>都営地下鉄 4路線・106駅：</strong>全106駅のエレベーター出口・号車案内を収録（公開資料調査・現地未確認）。オレンジ枠の駅（泉岳寺：ホームEVなし／高輪台：階段昇降機／日比谷：B3・B4閉鎖中／三田：A3時間制限・地上乗換／板橋区役所前：出口別条件）は特に注意が必要です。</li>' +
        '<li><strong>行き先 79施設：</strong>公式施設位置（9件）・トイレデータ照合位置（13件）・最寄り都営駅参考位置（57件）を区別して表示しています。</li>' +
      '</ul>' +
    '</div>';

    $('map-legend-box').innerHTML =
      '<span class="ml-item"><span class="ml-dot" style="background:#D97706"></span>モール(12)</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#00825C"></span>公共施設・図書館(44)</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#7C3AED"></span>動物園・科学館等(23)</span>' +
      '<span class="ml-item"><span class="ml-dot" style="background:#FFFFFF;border:2px solid #D55E00"></span>エレベーター注意駅</span>';

    if (!STATE.map || !STATE.mapReady) return;
    clearCustomLayers();

    var lineFeats = STATE.appData.lines.map(function (ln) {
      return {
        type: 'Feature',
        properties: { color: ln.color, name: ln.name },
        geometry: {
          type: 'LineString',
          coordinates: ln.stations.map(function (c) {
            var s = STATE.appData.stations[c];
            return [s.lon, s.lat];
          })
        }
      };
    });
    STATE.map.addSource('kd-lines', { type: 'geojson', data: { type: 'FeatureCollection', features: lineFeats } });
    STATE.map.addLayer({
      id: 'kd-lines-lyr', type: 'line', source: 'kd-lines',
      paint: { 'line-color': ['get', 'color'], 'line-width': 3.5, 'line-opacity': 0.85 }
    });

    var stFeats = Object.keys(STATE.appData.stations).map(function (c) {
      var s = STATE.appData.stations[c];
      var eg = s.evGuide;
      var evExitSummary = (eg && eg.ground && eg.ground.length)
        ? eg.ground.map(function (g) { return g.exit; }).join('・')
        : '';
      return {
        type: 'Feature',
        properties: { code: s.code, name: s.name, warn: s.bf.warnings.length ? 1 : 0, evCount: s.bf.evCount, evExit: evExitSummary, warnText: s.bf.warnings.join(' / '), url: s.officialUrl, urlVerified: s.officialUrlVerified ? 1 : 0 },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] }
      };
    });
    STATE.map.addSource('kd-stations', { type: 'geojson', data: { type: 'FeatureCollection', features: stFeats } });
    STATE.map.addLayer({
      id: 'kd-stations-lyr', type: 'circle', source: 'kd-stations',
      paint: {
        'circle-radius': ['case', ['==', ['get', 'warn'], 1], 7, 4],
        'circle-color': '#FFFFFF',
        'circle-stroke-color': ['case', ['==', ['get', 'warn'], 1], '#D55E00', '#334E68'],
        'circle-stroke-width': ['case', ['==', ['get', 'warn'], 1], 3, 1.5]
      }
    });

    var usedCoord = {};
    var destFeats = STATE.appData.dests.map(function (d) {
      var key = d.lat.toFixed(4) + ',' + d.lon.toFixed(4);
      var cnt = usedCoord[key] || 0;
      usedCoord[key] = cnt + 1;
      var ang = cnt * 2.399;
      var r = cnt === 0 ? 0 : 0.0012 * Math.sqrt(cnt);
      var col = d.catGroup === 'mall' ? '#D97706' : (d.catGroup === 'public' ? '#00825C' : '#7C3AED');
      var srcLbl = d.coordSource === 'facility' ? '公式施設位置' : (d.coordSource === 'hokonavi_toilet' ? 'トイレデータ照合位置' : '最寄り都営駅の参考位置');
      return {
        type: 'Feature',
        properties: { id: d.id, name: d.name, cat: d.cat, color: col, srcLbl: srcLbl },
        geometry: { type: 'Point', coordinates: [d.lon + r * Math.cos(ang), d.lat + r * Math.sin(ang)] }
      };
    });
    STATE.map.addSource('kd-dests', { type: 'geojson', data: { type: 'FeatureCollection', features: destFeats } });
    STATE.map.addLayer({
      id: 'kd-dests-lyr', type: 'circle', source: 'kd-dests',
      paint: {
        'circle-radius': 7,
        'circle-color': ['get', 'color'],
        'circle-stroke-color': '#FFFFFF',
        'circle-stroke-width': 2
      }
    });

    if (!STATE.mapBoundLayers['kd-stations-lyr']) {
      STATE.mapBoundLayers['kd-stations-lyr'] = true;
      STATE.map.on('click', 'kd-stations-lyr', function (ev) {
        var p = ev.features[0].properties;
        STATE.map.easeTo({ center: ev.lngLat, duration: 220 });
        STATE.popup.setLngLat(ev.lngLat).setHTML(
          '<strong>' + esc(p.code + ' ' + p.name + '駅') + '</strong><br>' +
          (p.evExit ? '地上エレベーター出口: <strong>' + esc(p.evExit) + '</strong>（現地未確認）<br>' : '') +
          '駅エレベーター目安: ' + esc(p.evCount) + '回' +
          (p.warnText ? '<br><span style="color:#B25000;font-weight:700">⚠ ' + esc(p.warnText) + '</span>' : '<br>エレベーターだけで地上〜ホーム移動可') +
          '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-outline btn-sm" id="pop-st-zoom">出入口を見る</button>' +
            '<a class="btn btn-primary btn-sm" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + (p.urlVerified ? '公式構内図 ↗' : '公式・各駅情報一覧 ↗') + '</a>' +
          '</div>'
        ).addTo(STATE.map);
        setTimeout(function () {
          var bz = $('pop-st-zoom');
          if (bz) bz.addEventListener('click', function () { STATE.popup.remove(); jumpToStationMap(p.code); });
        }, 20);
      });
    }

    if (!STATE.mapBoundLayers['kd-dests-lyr']) {
      STATE.mapBoundLayers['kd-dests-lyr'] = true;
      STATE.map.on('click', 'kd-dests-lyr', function (ev) {
        var p = ev.features[0].properties;
        STATE.map.easeTo({ center: ev.lngLat, duration: 220 });
        STATE.popup.setLngLat(ev.lngLat).setHTML(
          '<strong>' + esc(p.name) + '</strong><br>' +
          '<small>' + esc(p.cat) + ' ／ 位置: ' + esc(p.srcLbl) + '</small><br>' +
          '<div style="margin-top:8px;display:flex;gap:6px">' +
            '<button type="button" class="btn btn-primary btn-sm" id="pop-go-route">移動診断 →</button>' +
            '<button type="button" class="btn btn-outline btn-sm" id="pop-detail">詳細</button>' +
          '</div>'
        ).addTo(STATE.map);
        setTimeout(function () {
          var b1 = $('pop-go-route'), b2 = $('pop-detail');
          if (b1) b1.addEventListener('click', function () { STATE.popup.remove(); goToRouteForDest(+p.id); });
          if (b2) b2.addEventListener('click', function () { openDestDetailModal(+p.id); });
        }, 20);
      });
    }

    STATE.map.flyTo({ center: [139.752, 35.695], zoom: 11.4, duration: 500 });
  }

  /* ---------- モーダル：施設詳細・出典URL ---------- */
  function openDestDetailModal(destId) {
    var d = STATE.appData.dests[destId];
    if (!d) return;
    $('detail-modal-title').textContent = d.name + '（' + d.cat + '）';

    var fieldOrder = [
      'おむつ替え', '授乳', '屋内遊び', 'フードコート', '食事', 'エレベーター',
      '開館日時', '設備利用日時', '休館改装', '料金', '予約', '年齢', '利用条件', '経路'
    ];
    var dlHtml = '<dl class="detail-dl">';
    dlHtml += '<dt>所在地</dt><dd>' + esc(d.addr) + '</dd>';
    dlHtml += '<dt>最寄り都営駅</dt><dd>' + esc(d.stationNotes.join(' ／ ')) +
      (d.walkMin != null ? '（徒歩 ' + d.walkMin + '分' + (d.walkAdjacent ? '・隣接/直結' : '') + '）' : '（駅からの徒歩分数は未確認）') + '</dd>';
    dlHtml += '<dt>パパの利用可否</dt><dd>' + (maleAccessBadgeHtml(d) || '<span class="tag tag-muted">パパが授乳室に入れるかは未確認</span>') + '</dd>';
    if (d.toiletInfo) {
      var ti = [];
      if (d.toiletInfo.shared) ti.push('共用・多機能おむつ台');
      if (d.toiletInfo.male) ti.push('男性用おむつ台');
      if (d.toiletInfo.female) ti.push('女性用おむつ台');
      if (d.toiletInfo.bChair) ti.push('ベビーチェア');
      dlHtml += '<dt>国交省バリアフリートイレ情報</dt><dd><span class="tag tag-real">ほこナビ</span> ' + esc(ti.join('・') || '車いす対応トイレ登録あり') + '</dd>';
    }

    fieldOrder.forEach(function (fk) {
      var obj = d.details[fk];
      if (!obj) return;
      var links = (obj.u || []).filter(Boolean).slice(0, 2).map(function (u, i) {
        return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">公式出典' + (i + 1) + '</a>';
      }).join(' / ');
      dlHtml += '<dt>' + esc(fk) + '</dt><dd>' + formatDetailVal(obj.v, fk) +
        (links ? '<div style="margin-top:2px;font-size:0.8rem">' + links + '（確認日: ' + esc(obj.d) + '）</div>' : '') + '</dd>';
    });
    dlHtml += '</dl>';

    $('detail-modal-body').innerHTML =
      '<div style="margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" class="btn btn-primary btn-sm" id="mdl-go-route">この施設への移動時間を診断 →</button>' +
        '<button type="button" class="btn btn-outline btn-sm" id="mdl-toggle-cmp">' +
          (STATE.compareIds.indexOf(d.id) >= 0 ? '✓ 比較中（外す）' : '＋ レーダーで比べる') +
        '</button>' +
      '</div>' + dlHtml;

    $('mdl-go-route').addEventListener('click', function () {
      $('detail-modal').hidden = true;
      goToRouteForDest(d.id);
    });
    $('mdl-toggle-cmp').addEventListener('click', function () {
      toggleCompare(d.id);
      $('detail-modal').hidden = true;
    });
    $('detail-modal').hidden = false;
  }

  /* ---------- モーダル：出典・ライセンス・根拠 ---------- */
  function openAboutModal() {
    var meta = STATE.appData ? STATE.appData.meta : null;
    var sb = meta && meta.speedBasis;
    var cite = L.citationText(meta, location.href, meta && meta.builtAt);

    var html = '<div class="alert-box alert-warn"><strong>公共交通オープンデータセンター（ODPT）利用通知：</strong><br>' + esc(L.ODPT_NOTICE) + '</div>';

    if (sb) {
      html += '<h3>1. 移動時間の計算根拠（実データ・実測値・仮定の区別）</h3>' +
        '<ul class="spot-list">' +
          '<li><span class="tag tag-real">公式時刻表</span> <strong>都営地下鉄・都営バス時刻表（GTFS）：</strong>都営地下鉄は平日・土休日および <code>calendar_dates.txt</code>（2026年12月30・31日の土休日運行や祝日を含む）を直接反映。都営バス（海01・東15・東16・門19・都05-2）は平日・土曜・日曜休日の3区分に加え、<code>calendar_dates.txt</code>（2026年12月28日〜2027年2月24日収録）の年末年始特別ダイヤ・1月2日の日曜休日ダイヤ等を反映しています。なお、元GTFSデータで2026年12月29〜31日の海01の便が未収録のため、該当日は未収録として正直に表示します。</li>' +
          '<li><span class="tag tag-real">公式駅設備</span> <strong>都営地下鉄 バリアフリー設備一覧（106駅）＋全106駅エレベーター・9組乗換道順の公開資料調査：</strong>地上〜改札階・改札階〜ホーム階のエレベーター出口・号車・間違えやすい出口、および都営4路線間9組の方面別乗換道順（森下1回・新宿/神保町/大門2回・春日2回または目黒方面4回・蔵前地上3回・三田地上4回・新橋〜汐留4回・東日本橋〜馬喰横山 押上方面1回/西馬込方面EVのみ未確認）を反映しています。文章・図の転載制限を守るため、資料の文章を写さず事実を独自の短い言葉で整理し出典URLを添えています。</li>' +
          '<li><span class="tag tag-obs">歩行実測</span> <strong>ベビーカーで歩く速さ：</strong>実測調査（' + esc(sb.source) + ' の表2）で観測された、ベビーカーを押して歩く9人の平均 <strong>秒速 ' + sb.strollerMps + 'm（ばらつき σ=' + sb.strollerSigma + '）</strong>を使用。一般歩行モデル値 秒速 ' + sb.adultModelMps + 'm（徒歩分数の一般的な基準 80m/分≒秒速1.33m）との比で徒歩分数を換算しています。</li>' +
          '<li><span class="tag tag-assume">仮定・実測なし</span> <strong>エレベーター待ち・探す時間と乗換所要時間：</strong>実測データが見つかっていないため、短く見積もりすぎないよう初期値は大きめの <strong>5分/回（仮定）</strong>とし、利用者自身が 1〜8分/回 で調整できるようにしています。乗換の徒歩時間は駅中心間の距離からの目安＋各乗換の調査済みエレベーター回数×仮定分で試算しています（三田の「16分」は都議会記録で紹介された1人の実例で原文未確認のため計算には使っていません）。</li>' +
          '<li><strong>「未確認」の扱い：</strong>行き先79施設は公式ページを1件ずつ確認した事実です。「未確認」は「無い」ではないため、レーダーチャートでも0点にせず線を切って「?」表示にし、総合順位は出しません。</li>' +
        '</ul>';
    }

    if (meta && meta.sources) {
      var fetchedStr = formatIsoDateJa(meta.staticDataFetchedAt || (meta.trainFeed && meta.trainFeed.fetchedAt) || '2026-12-28');
      var ccByItems = meta.sources.filter(function (s) {
        return s.modified && s.licenseUrl && s.licenseUrl.indexOf('creativecommons.org/licenses/by/4.0') >= 0;
      });
      html += '<h3 style="margin-top:16px">2. 使用オープンデータ・出典・ライセンス</h3>';
      html += '<div class="source-card">' +
        '<strong>データの取得日：</strong>都営地下鉄・都営バスの時刻表 ' + esc(formatIsoDateJa(meta.timetableFetchedAt)) + '、ほか ' + esc(fetchedStr) + '<br>' +
        '<p style="margin:6px 0 4px"><strong>' + esc(meta.ccByModifiedNotice || 'このアプリは、以下の著作物を改変して利用しています。') + '</strong></p>' +
        '<ul class="spot-list" style="margin:4px 0 0">';
      ccByItems.forEach(function (s) {
        html += '<li>' + esc(s.provider) + '、' + esc(s.name) + '、クリエイティブ・コモンズ・ライセンス 表示4.0国際（<a href="' + esc(s.licenseUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(s.licenseUrl) + '</a>）</li>';
      });
      html += '</ul></div>';

      meta.sources.forEach(function (s) {
        var licHtml = s.licenseUrl
          ? '<a class="tag tag-info" href="' + esc(s.licenseUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(s.license) + '</a>'
          : '<span class="tag tag-info">' + esc(s.license) + '</span>';
        var fetchedPart = s.fetchedAt ? ' / 取得日: ' + esc(formatIsoDateJa(s.fetchedAt)) : '';
        html += '<div class="source-card">' +
          '<strong>' + esc(s.name) + '</strong> ' + licHtml + '<br>' +
          '<small>提供: ' + esc(s.provider) + fetchedPart + (s.url ? ' / <a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">公開ページ</a>' : '') + '</small><br>' +
          '<small>' + esc(s.note) + '</small>' +
        '</div>';
      });
    }

    html += '<h3 style="margin-top:16px">3. 本アプリで扱っていない範囲（限界）</h3>' +
      '<ul class="spot-list">' +
        '<li><strong>駅エレベーター・乗換道順は公開資料の調査であり現地未確認です：</strong>公式以外の資料1つだけの駅（築地市場・代々木・神保町・両国・浜町・東新宿・落合南長崎・本蓮沼・小川町・新宿西口・都庁前・志村坂上・青山一丁目）には警告タグを付けています。</li>' +
        '<li><strong>エレベーターの使える時間はほとんどの駅で未確認です：</strong>三田（A3）の終了時刻は23:00と23:30で資料が分かれています。日比谷（B3・B4）は閉鎖中（代替B5・D7）、泉岳寺はホームへのエレベーター未整備（交通局2026年1月評価）、東日本橋〜馬喰横山（西馬込方面）はEVのみの経路未確認、新橋〜汐留は地下通路途中の段差未確認です。</li>' +
        '<li><strong>時刻表データに発車番線は含まれていません：</strong>西馬込・大島・高島平など番線ごとにエレベーターが分かれる駅では、改札付近の発車案内表示で番線をご確認ください。</li>' +
        '<li><strong>施設の公式案内出口と駅のエレベーター出口が異なる場合があります：</strong>公式徒歩分数の基準出口と駅のエレベーター出口が違う施設では注意表示を出し、エレベーター出口からの徒歩時間・道順がデータに無い旨を明示しています。</li>' +
        '<li><strong>ホームへのエレベーターが無い駅（泉岳寺・高輪台）での乗り換え：</strong>ベビーカー経路では直通便やエレベーターのある駅での乗り換えを優先回避しています。</li>' +
        '<li><strong>ページ下の問合せ注意について：</strong>「公共交通事業者への直接の問合せは行わないでください」は本アプリの表示内容や不具合についてのお願いです。当日のエレベーター稼働状況や駅での介助・道案内は各駅の窓口へお問い合わせください。</li>' +
        '<li>JR・東京メトロ・私鉄の時刻表は含みません。他社線乗換が必要な施設は「都営駅まで」の時間を明示しています。</li>' +
        '<li>非商用条件の国土数値情報（P13・P27）および限定公開のほこナビ大江戸線12駅データは使用していません。</li>' +
        '<li>駅周辺の出入口・エレベーター位置（OpenStreetMap）は他社線や周辺ビルが混ざったり、エスカレーターのみの出口が含まれる場合があるため参考表示としています。都営公式ページは、実在を確認できた14駅（西大島・大島・住吉・森下・月島・新宿・新宿三丁目・浅草・三田・大門・都庁前・蔵前・代々木・汐留／19駅コード）は個別駅ページへ、その他の駅は都営公式「各駅情報」一覧（<a href="https://www.kotsu.metro.tokyo.jp/subway/stations/" target="_blank" rel="noopener noreferrer">kotsu.metro.tokyo.jp/subway/stations/</a>）へ案内しています。</li>' +
        '<li>国土交通省「ほこナビ」歩道データは新宿駅周辺（2018年時点）・上野駅周辺（2019年時点）の地上歩道中心で、駅構内や最新の工事状況は反映されません。</li>' +
      '</ul>';

    html += '<h3 style="margin-top:16px">4. 出典の書き方（コピー用）</h3>' +
      '<textarea id="cite-box" class="cite-textarea" rows="4" readonly>' + esc(cite) + '</textarea>' +
      '<div style="margin-top:8px"><button type="button" class="btn btn-outline btn-sm" id="btn-copy-cite">出典テキストをコピー</button> <span id="copy-msg" class="sub-desc"></span></div>';

    $('about-modal-body').innerHTML = html;
    $('btn-copy-cite').addEventListener('click', function () {
      var ta = $('cite-box');
      ta.select();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(ta.value).then(function () { $('copy-msg').textContent = 'コピーしました。'; });
      } else {
        document.execCommand('copy');
        $('copy-msg').textContent = 'コピーしました。';
      }
    });
    $('about-modal').hidden = false;
  }

  init();
})();
