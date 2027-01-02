;(function (global) {
  'use strict';

  // ==========================================================================
  // Genmu Internationalization Engine (`window.GenmuI18n`)
  // Extensible locale architecture; v1 ships Simplified Chinese (`zh`) & English (`en`).
  // Translates static shell markup AND dynamic modals/palettes/mixer/showcase live.
  // ==========================================================================

  const STORAGE_KEY = 'genmu_lang_v1';

  // Exact-phrase dictionary (Chinese -> English) covering all studio chrome,
  // toolbar, palette, inspector, mixer, practice tools, tuner, audio sync,
  // creator studio, welcome workbench, command palette, and showcase labels.
  const ZH_TO_EN = {
    // Header & menus
    '弦木': 'Genmu',
    '文件': 'File',
    '编辑': 'Edit',
    '曲谱': 'Score',
    '视图': 'View',
    '工作台': 'Workbench',
    '最近打开 / 工作台': 'Recent / Workbench',
    '我的曲谱库 / 工作台': 'My Library / Workbench',
    '我的曲谱库': 'My Library',
    '打开文件夹': 'Open Folder',
    '示范：暮色里的风': 'Demo: Twilight Breeze',
    '示范：晨光 · 双吉他': 'Demo: Morning Light (Duo)',
    '暮色里的风（单吉他）': 'Twilight Breeze (Solo Guitar)',
    '晨光（双吉他 + 拍箱多轨）': 'Morning Light (Duo + Body Perc)',
    '新建曲谱': 'New Score',
    '导入曲谱…': 'Import Score…',
    '新建空白曲谱': 'New Blank Score',
    '撤销': 'Undo',
    '重做': 'Redo',
    '切换休止': 'Toggle Rest',
    '新增小节': 'Insert Bar',
    '拍号设置': 'Time Signature',
    '中途换夹 / 蜘蛛夹': 'Mid-Song / Spider Capo',
    '乐段、反复与速度': 'Sections, Repeats & Tempo',
    '和弦指法库': 'Chord Library',
    '定位问题小节': 'Jump to Problem Bar',
    '记号说明': 'Notation Legend',
    '五线谱 + 六线谱': 'Staff + TAB',
    '多轨总谱视图': 'Grand Score View',
    '记号风格：标准': 'Notation: Standard',
    '记号风格：指弹': 'Notation: Fingerstyle',
    '品位：相对': 'Frets: Relative',
    '品位：绝对': 'Frets: Absolute',
    '力度编辑条': 'Velocity Lane',
    '播放自动跟随': 'Auto-Follow Playback',
    '界面主题：暗': 'UI Theme: Dark',
    '界面主题：亮': 'UI Theme: Light',
    '界面主题：自动': 'UI Theme: Auto',
    '界面 · 暗': 'UI · Dark',
    '界面 · 亮': 'UI · Light',
    '界面 · 自动': 'UI · Auto',
    '谱纸': 'Paper',
    '白纸': 'White',
    '暖纸': 'Warm',
    '暗夜': 'Dark',
    '白纸谱': 'White Paper',
    '暖纸谱': 'Warm Paper',
    '暗夜谱': 'Dark Paper',
    '语言：中文 / English': 'Language: English / 中文',
    '读谱': 'Read',
    '主页': 'Home',
    '我的工作台': 'Workbench',
    '快速开始': 'Quick Start',
    '空白钢弦六线谱': 'Blank Steel-String TAB',
    '标准调弦 · 4/4 拍从零打谱': 'Standard tuning · 4/4 blank tablature',
    'DADGAD 指弹模板': 'DADGAD Fingerstyle Template',
    '开放调弦 · 8 小节即刻编曲': 'Open tuning · 8-bar fingerstyle sketch',
    '单轨示范': 'Solo Demo',
    '暮色里的风': 'Twilight Breeze',
    '单吉他指弹与琴箱节奏 · 11 小节': 'Solo fingerstyle + body perc · 11 bars',
    '三轨 · Capo 5': '3 Tracks · Capo 5',
    '晨光 · 双吉他': 'Morning Light (Duo)',
    '主奏 + 伴奏 + 琴箱打击乐 · 8 小节': 'Lead + rhythm + body perc · 8 bars',
    '49 技巧': '49 Techniques',
    '技巧与音效全览': 'Sound Showcase',
    '实时试听 49 项指弹技巧与 5×5 敲击': 'Audition 49 techniques & 5×5 body matrix',
    '回到当前曲谱': 'Back to Active Score',
    '+ 新建曲谱': '+ New Score',
    '最近修改': 'Recent',
    '按名称': 'Name',
    '启动时默认': 'On Startup',
    '打开主页工作台': 'Open Home Workbench',
    '自动打开最近曲谱': 'Reopen Most Recent Score',
    '曲谱库还是空的 — 拖入曲谱文件即可开始': 'Your library is empty — drop a score file to start',
    '支持 Guitar Pro (.gp / .gp3–.gp8 / .gpx)、MusicXML (.musicxml / .xml) 与弦木工程 (.genmu.json)': 'Supports Guitar Pro (.gp/.gp3–.gp8/.gpx), MusicXML, and Genmu (.genmu.json)',
    '音效': 'Sounds',
    '全曲概览': 'Overview',
    '虚拟指板': 'Fretboard',
    '指板': 'Fretboard',
    '输入 0–24 品位或填入下方和弦': 'Type 0–24 fret or insert a chord below',
    '工具': 'Tools',
    '按谱吉他调音器': 'Score Guitar Tuner',
    '吉他调音器': 'Guitar Tuner',
    '原曲音频对照轨': 'Audio Sync Track',
    '对照音轨': 'Audio Sync',
    '录屏谱条': 'Video Strip',
    '谱架只读防误触锁': 'Music Stand Lock',
    '谱架只读锁': 'Stand Lock',
    '命令面板 (Ctrl+K)': 'Command Palette (Ctrl+K)',
    '音效全览': 'Sound Showcase',
    '新建': 'New',
    '导入': 'Import',
    '保存': 'Save',
    '导出 WAV': 'Export WAV',
    '导出工程 (.json)': 'Export Project (.json)',
    '导出 Guitar Pro (.gp)': 'Export Guitar Pro (.gp)',
    '另存工程为…': 'Save Project As…',
    '按轨分轨 WAV (Stems)': 'Export Track Stems (WAV)',
    '分轨 WAV': 'Track Stems (WAV)',
    '导出选区 WAV': 'Export Selection WAV',
    '导出 MusicXML': 'Export MusicXML',
    '导出 MIDI (.mid)': 'Export MIDI (.mid)',
    '导出 MIDI': 'Export MIDI',
    '打印 / 导出 PDF': 'Print / Export PDF',
    '打印或导出 PDF': 'Print or Export PDF',
    '帮助': 'Help',

    // Transport & arrangement
    '变速': 'Speed',
    '原速 100%': 'Original 100%',
    '循环渐加速…': 'Speed Trainer…',
    '节拍器': 'Metronome',
    '预备拍': 'Count-in',
    '编辑': 'Edit',
    '专注读谱': 'Focus Read',
    '全曲': 'Song',
    '乐段': 'Section',
    '试听本段': 'Play Section',
    '继续全曲': 'Full Song',
    '选区': 'Range',
    '清除选区': 'Clear Range',
    '试听选区': 'Play Range',

    // Fretboard & score toolbar
    '钢弦木吉他': 'Acoustic Steel Guitar',
    '12 品': '12 Frets',
    '24 品': '24 Frets',
    '指板录入': 'Fretboard Input',
    '试听本列': 'Audition Beat',
    '页式': 'Page',
    '双页': '2-Page',
    '流式': 'Flow',
    '五线+TAB': 'Staff+TAB',
    '总谱': 'Grand',
    '相对品': 'Rel Fret',
    '绝对品': 'Abs Fret',
    '标准记号': 'GP Style',
    '指弹记号': 'Fingerstyle',
    '品位盘': 'Keypad',
    '开关触屏品位数字键盘': 'Toggle Touch Fret Keypad',
    '清单': 'List',
    '查看全部拍数异常小节列表': 'List all bars with rhythm issues',
    '框选': 'Range',
    '区间选择': 'Range Select',
    '循环此段': 'Loop Here',
    '擦除': 'Erase',
    '属性': 'Inspector',
    '收起': 'Hide',
    '退出读谱': 'Exit Read',
    '锁谱': 'Stand Lock',
    '触屏品位键盘': 'Touch Fret Keypad',
    '记号面板': 'Notation',
    '谱面': 'Score',
    '跟随播放': 'Auto-Follow',
    '自由浏览': 'Free Scroll',
    '回到播放位': 'Re-Follow',
    '四分': '1/4',
    '八分': '1/8',
    '十六分': '1/16',
    '三连音': 'Triplet',
    '自动顺延': 'Auto shift',
    '拍号': 'Meter',
    '调弦': 'Tuning',
    '换夹': 'Capo',
    '拧弦': 'Detune',
    '敲桥': 'Tamb',
    '轮指': 'Trem',
    '撤夹': 'Capo Off',
    '反复': 'Repeat',
    '段落': 'Section',
    '和弦': 'Chords',
    '符号': 'Legend',
    '打印/PDF': 'Print/PDF',
    '加小节': 'Bar',

    // Footer & column bar
    '拍数完整': 'Meter OK',
    '力度': 'Velocity',
    '休止': 'Rest',
    '插入列': 'Insert Beat',
    '删除列': 'Delete Beat',
    '清空本列': 'Clear Beat',
    '擦除音符或敲击': 'Erase note or hit',
    '就绪': 'Ready',
    '播放中': 'Playing',
    '预备拍…': 'Count-in…',
    '正在加载录音…': 'Loading samples…',
    '拖动全曲概览选择小节': 'Drag overview ribbon to select bars',
    '在全曲概览上拖动选择小节': 'Drag overview ribbon to select bars',
    '48 kHz　立体声': '48 kHz · Stereo',
    '48 kHz 立体声': '48 kHz · Stereo',
    '空格': 'Space',
    '播放': 'Play',
    '品位': 'Frets',
    '时值': 'Duration',
    '技巧': 'Articulation',
    '命令面板': 'Command Palette',
    '检查更新…': 'Check for Updates…',
    '检查软件更新 (OTA)': 'Check for Updates (OTA)',
    '发现新版本，点击查看更新': 'New version available — click to view update',
    '更新通道': 'Update Channel',
    '正式版': 'Stable',
    '夜间版': 'Nightly',
    '切换并安装': 'Switch & Install',
    '自动': 'Auto',
    'P.M. 闷音': 'P.M. Mute',
    'H/P 击勾': 'H/P',
    'S 连滑': 'S Slide',
    'S·滑拨': 'S·Shift',
    '↗ 滑入': '↗ In',
    '↘ 滑出': '↘ Out',
    '∿ 揉弦': '∿ Vib',

    // Bottom Multi-Track Mixer
    '多轨混音': 'Multi-Track Mixer',
    '纯原声钢弦吉他 + 全吉他琴箱打击乐': 'Pure Steel-String Guitar + Acoustic Body Percussion',
    '+ 钢弦吉他轨': '+ Steel Guitar',
    '+ 吉他拍箱轨': '+ Body Perc',
    '总谱视图': 'Grand Score',
    '收起': 'Collapse',
    '展开混音器': 'Expand Mixer',
    '钢弦': 'Guitar',
    '拍箱': 'Body',
    '音量': 'Vol',
    '声像': 'Pan',
    '全吉他琴箱敲击': 'Acoustic Guitar Body Perc',
    '吉他琴箱敲击': 'Guitar Body Perc',

    // Left Palette (GTPEditor)
    '指弹技巧': 'Techniques',
    '时值与节奏': 'Duration & Rhythm',
    '力度记号': 'Dynamics',
    '力度与表情': 'Dynamics & Marks',
    '记谱表情': 'Expression',
    '左手技巧': 'Left Hand',
    '连音与滑音': 'Legato & Slides',
    '揉推与点弦': 'Vib, Bend & Tap',
    '虚按与品丝': 'Fret & Dead',
    '右手技巧': 'Right Hand',
    '拨扫与轮指': 'Strums & Rolls',
    '触弦与止音': 'Pluck & Stops',
    '泛音触点': 'Harmonics',
    '打板与琴箱': 'Body & Perc',
    '左手与滑连': 'Left Hand & Legato',
    '泛音家族': 'Harmonics',
    '指弹绝活': 'Fingerstyle',
    '右手与击弦': 'Right Hand & Perc',
    '表情与奏法': 'Articulation',
    '小节与结构': 'Bar & Structure',
    '全': 'Whole',
    '二': 'Half',
    '四': '1/4',
    '八': '1/8',
    '十六': '1/16',
    '三十二': '1/32',
    '附点': 'Dot',
    '三连': 'Triplet',
    '延音': 'Ring',
    '击勾': 'Leg.',
    '连滑': 'Slide',
    '滑拨': 'Shift',
    '滑入': 'In',
    '滑出': 'Out',
    '揉弦': 'Vib',
    '推弦': 'Bend',
    '倚音': 'Grace',
    '左点': 'L.Tap',
    '制音': 'Dead',
    '闷音': 'Mute',
    '打品': 'Buzz',
    '清技巧': 'Clear',
    '自然': 'Nat',
    '人工': 'Art',
    '拍泛': 'Tap',
    '轮扫': 'Roll',
    '下扫': 'Down',
    '上扫': 'Up',
    '琶音': 'Arp',
    '同击': 'AM',
    '扫击': 'AM↓',
    '上击': 'AM↑',
    '修饰': 'Mod',
    '右点': 'R.Tap',
    '拇指': 'T.A.',
    '板拍': 'Slap',
    '底鼓': 'PM',
    '敲箱': '5×5',
    '轻×': 'Lt×',
    '轻闷': 'Light',
    '跳音': 'Stac.',
    '重音': 'Acc.',
    '幽灵': 'Ghost',
    '宽揉': 'Wide',
    '琴颈': 'Neck',
    '轻收': 'Catch',
    '短扫': 'Bass',
    '护板': 'Golpe',
    '擦箱': 'Swish',
    '刮弦': 'Scrape',
    '切音': 'Choke',
    '巴托克': 'Snap',
    '甲触': 'Nail',
    '弦区': 'Zone',
    '近指板': 'S.T.',
    '桥边': 'Pont.',
    '夹后': 'B.Capo',
    '枕后': 'B.Nut',
    '+小节': '+Bar',
    '小节': 'Bar',
    '复制': 'Dup',
    '复制小节': 'Copy Bar',
    '删节': 'Del',
    '删小节': 'Del',
    '删除小节': 'Delete Bar',
    '和弦库': 'Chord Lib',

    // Right Inspector Tabs & Controls
    '记谱': 'Score',
    '演绎': 'Perform',
    '音符': 'Note',
    '奏法': 'Gesture',
    '轨道': 'Track',
    '空间': 'Space',
    '音色': 'Tone',
    '当前弦': 'String',
    '左手记谱': 'Left-Hand Notation',
    '右手记谱': 'Right-Hand Notation',
    '快捷技巧开关': 'Quick Marks',
    '当前拍': 'Current Beat',
    '整列': 'Whole Beat',
    '和弦指法': 'Chord Fingering',
    '左手释放与滑音': 'LH Release & Slides',
    '释放时长': 'Release Taper',
    '滑音落点': 'Slide Landing',
    '右手触弦与声部': 'RH Voicing & Strums',
    '单音 / 整拍': 'Note / Beat',
    '拨弦位置': 'Pluck Position',
    '整拍力度': 'Beat Velocity',
    '右手触弦快捷开关': 'Quick RH Articulations',
    '右手敲击与打击层': 'Body Hits & Auto-Perc',
    '演绎微调重置': 'Performance Reset',
    '保留记谱与指法': 'Keep Score & Fingering',
    '重置本拍演绎': 'Reset Beat',
    '重置本轨演绎': 'Reset Track',
    '音符时值': 'Duration',
    '休止时值': 'Rest Dur',
    '自然延音': 'Let Ring',
    '十六分音符': '16th Note',
    '八分音符': '8th Note',
    '四分音符': 'Quarter Note',
    '二分音符': 'Half Note',
    '全音符': 'Whole Note',
    '原谱时值': 'Score Dur',
    '演奏方式': 'Stroke Mode',
    '当前列': 'Current Beat',
    '指弹': 'Pick',
    '拨弦力度': 'Beat Velocity',
    '单音力度': 'Note Velocity',
    '指肚 ↔ 指甲': 'Flesh ↔ Nail',
    '连接与修饰': 'Links & Articulation',
    '同弦连接': 'String Link',
    '接下一音': 'Link Next',
    'H · 击弦': 'H · Hammer-On',
    'P · 勾弦': 'P · Pull-Off',
    '滑到重拨': 'Shift Slide',
    '↗ 高音滑出': '↗ Slide Out Up',
    '↘ 低音滑出': '↘ Slide Out Down',
    '无连接': 'No Link',
    '揉弦 ∿': 'Vibrato ∿',
    '× 制音': '× Dead Note',
    '人工泛音': 'A.H. Harmonic',
    '拍泛音': 'T.H. Tap Harm',
    '已重置本拍演绎微调（记谱与指法已保留）': 'Reset beat performance overrides (notation preserved)',
    '本拍当前无演绎微调': 'No performance overrides on this beat',
    '已重置本轨演绎微调与琴体声学（记谱与指法已保留）': 'Reset track performance & body acoustics (notation preserved)',
    '本轨当前无演绎微调或声学配置': 'No performance or acoustics overrides on this track',
    '同弦滑音': 'String Slides',
    '重拨': 'Pick',
    '移除': 'Remove',
    '起音滑入': 'Slide In',
    '不滑入': 'None',
    '低 1 品 ↗': '1 fr below ↗',
    '低 2 品 ↗': '2 fr below ↗',
    '低 3 品 ↗': '3 fr below ↗',
    '高 1 品 ↘': '1 fr above ↘',
    '高 2 品 ↘': '2 fr above ↘',
    '高 3 品 ↘': '3 fr above ↘',
    '左手动作': 'Release Mode',
    '自动判断': 'Auto',
    '持续按住': 'Hold',
    '到时松指': 'Lift',
    '到时制音': 'Damp',
    '单音打品': 'Note Buzz',
    '左手指法': 'LH Finger',
    '右手指法': 'RH Finger',
    '自动': 'Auto',
    '拍点标注': 'Beat Text',
    '添加标注…': 'Add Text…',
    '干净': 'Clean',
    '随力度': 'Dynamic',
    '轻碰': 'Light',
    '突出': 'Heavy',
    '填入和弦': 'Insert Chord',
    '右手触弦': 'Right Hand',
    'AM 同击': 'AM Strike',
    'AM 下扫 ↓': 'AM Brush ↓',
    'AM 上扫 ↑': 'AM Brush ↑',
    'AM 修饰…': 'AM Mod…',
    '指板拍': 'Board Slap',
    'TA 拇指击弦': 'Thumb Attack',
    '轻闷扫': 'Light Muted',
    '静音止弦': 'Silent Stop',
    '扫弦快慢': 'Strum Speed',
    '自动快慢': 'Auto Speed',
    '利落急扫 · 35ms': 'Crisp · 35ms',
    '标准扫弦 · 65ms': 'Standard · 65ms',
    '舒展琶音 · 110ms': 'Broad · 110ms',
    '宽缓拨琶 · 170ms': 'Wide · 170ms',
    '原谱自定义速度': 'Custom Score Speed',
    '普通触弦': 'Normal',
    '小轮扫 × 2': 'Rasgueado ×2',
    '小轮扫 × 3': 'Rasgueado ×3',
    '弗拉门戈 × 4': 'Rasgueado ×4',
    '五连轮扫 × 5': 'Rasgueado ×5',
    '常规时值': 'Standard',
    '附点时值': 'Dotted',
    '连音时值': 'Tuplets',
    '三十二分音符': '32nd Note',
    '附点十六分': 'Dotted 16th',
    '附点八分': 'Dotted 8th',
    '附点四分': 'Dotted Quarter',
    '附点二分': 'Dotted Half',
    '双附点三十二分': 'Double-Dot 32nd',
    '双附点十六分': 'Double-Dot 16th',
    '双附点八分': 'Double-Dot 8th',
    '双附点四分': 'Double-Dot Qtr',
    '双附点二分': 'Double-Dot Half',
    '十六分三连音': '16th Triplet',
    '八分三连音': '8th Triplet',
    '四分三连音': 'Quarter Triplet',
    '十六分三连音 (3:2)': '16th Triplet (3:2)',
    '八分三连音 (3:2)': '8th Triplet (3:2)',
    '四分三连音 (3:2)': 'Quarter Triplet (3:2)',
    '三十二分五连音 (5:4)': '32nd Quintuplet (5:4)',
    '十六分五连音 (5:4)': '16th Quintuplet (5:4)',
    '八分五连音 (5:4)': '8th Quintuplet (5:4)',
    '四分五连音 (5:4)': 'Quarter Quintuplet (5:4)',
    '三十二分六连音 (6:4)': '32nd Sextuplet (6:4)',
    '十六分六连音 (6:4)': '16th Sextuplet (6:4)',
    '八分六连音 (6:4)': '8th Sextuplet (6:4)',
    '十六分五连音': '16th Quintuplet',
    '八分五连音': '8th Quintuplet',
    '试听轮扫': 'Audition Ras.',
    '听单扫': 'Audition Plain',
    '滑音': 'Slide',
    '选中滑音起点': 'On Slide Start',
    '落点': 'Landing',
    '落点不拨': 'Legato',
    '落点重拨': 'Re-pick',
    '滑出收音': 'Exit',
    '各弦不同': 'Mixed',
    '滑动曲线': 'Slide Curve',
    '自然加减速': 'Natural',
    '手指匀速': 'Steady',
    '先快后慢': 'Early',
    '先慢后快': 'Late',
    '起拍急滑': 'Pickup Fast',
    '滑动用时': 'Slide Time',
    '自动用时': 'Auto',
    '55 毫秒': '55 ms',
    '100 毫秒': '100 ms',
    '160 毫秒': '160 ms',
    '240 毫秒': '240 ms',
    '350 毫秒': '350 ms',
    '500 毫秒': '500 ms',
    '只听滑弦': 'Solo Slide',
    '装饰连滑': 'Grace Slide',
    '夹起视图': 'Capo Focus',
    '自动进拍': 'Auto-Step',
    '敲击': 'Body Hit',
    '类型': 'Type',
    '无敲击': 'None',
    'PM 掌根敲音孔上方': 'PM Palm Kick',
    '拍琴箱': 'Body Hit',
    '敲面板': 'Top Tap',
    '拍弦': 'String Slap',
    '敲击设置': 'Hit Setup…',
    '自动打击层': 'Auto Perc',
    '停用': 'Mute',
    '已关': 'Off',
    '拍箱轨': 'Body Perc',
    '底鼓用 PM': 'Kick as PM',
    '拍箱音量': 'Perc Volume',

    // Track Inspector
    '当前轨道': 'Active Track',
    '当前轨': 'Active Track',
    '轨道名称': 'Track Name',
    '乐器类型': 'Instrument',
    '原声钢弦吉他': 'Steel-String Guitar',
    '吉他琴箱打击轨': 'Guitar Body Percussion',
    '调弦与变调夹': 'Tuning & Capo',
    '调弦预设': 'Tuning Preset',
    '自定义调弦': 'Custom Tuning',
    '变调夹 (Capo)': 'Capo',
    '变调夹': 'Capo',
    '当前变调夹': 'Active Capo',
    '逐弦微调与变调夹设置…': 'Fine-Tune Strings & Capo…',
    '当前小节中途换夹 / 蜘蛛夹…': 'Mid-Song / Spider Capo…',
    '琴体声学模型': 'Body Acoustics',
    '琴体型号': 'Body Model',
    '默认原声': 'Neutral',
    'OM 指弹': 'OM Fingerstyle',
    'Dreadnought 大琴体': 'Dreadnought',
    'Parlor 复古小琴体': 'Parlor',
    '温暖录音室': 'Warm Studio',
    '共振频响微调': 'Resonance Fine-Tune',
    '箱体温暖度': 'Body Warmth',
    '面板明亮度': 'Top Brightness',
    '空气腔共振': 'Air Resonance',
    '跨弦耦合': 'String Coupling',
    '拍箱与打击混音': 'Body Percussion Mix',
    '无': 'None',
    '混音与声像': 'Mix & Pan',
    '轨道音量': 'Track Volume',
    '立体声像 (Pan)': 'Stereo Pan',
    '立体声像': 'Stereo Pan',
    '居中 C': 'Center C',

    // Tone Inspector
    '风格预设': 'Sound Presets',
    '原木均衡': 'Natural Wood',
    '星光清透': 'Starlight Clear',
    '清透明亮': 'Crisp & Bright',
    '温暖指弹': 'Warm Finger',
    '干声监听': 'Dry Studio',
    '常用声学调节': 'Core Acoustic Controls',
    '自然延音与共振': 'Sympathetic Resonance',
    '木房混响': 'Wood Room',
    '明亮度': 'Brightness',
    '自然打品': 'Fret Buzz',
    '高级演奏与细节参数': 'Advanced Acoustic Details',
    '旋律突出': 'Melody Focus',
    '滑弦摩擦': 'String Squeak',
    '闷弦压力': 'Palm Pressure',
    '律动与动态': 'Groove & Dynamics',
    '演奏变化': 'Humanize',
    '乐句起伏': 'Phrase Arc',
    '拍点松紧': 'Timing Feel',
    '拇指先行': 'Thumb Lead',
    '连扫律动': 'Strum Flow',
    '连扫首音': 'Downbeat Accent',
    '击打与制音': 'Percussion & Muting',
    'PM 底鼓': 'PM Palm Kick',
    '复位 33%': 'Reset 33%',
    '闷扫回程': 'Muted Return',
    '拍泛音撞击': 'T.H. Impact',
    'AM 撞击声': 'AM Contact',

    // Showcase
    '演奏技巧百科': 'Technique Encyclopedia',
    '琴箱敲击矩阵': 'Body Hit Matrix',
    '底层采样直听': 'Raw Sample Explorer',
    '轻': 'Soft',
    '中': 'Med',
    '重': 'Loud',
    '干 0%': 'Dry 0%',
    '木房': 'Room',
    '宽敞': 'Hall',
    '共振 开': 'Resonance On',
    '共振 关': 'Resonance Off',
    '依次连播': 'Play All',
    '停止连播': 'Stop Sequence',
    '停止': 'Stop',
    '返回编辑': 'Back to Editor',
    '全部技巧': 'All Techniques',
    '基础与把位': 'Basics & Positions',
    '扫弦与轮扫': 'Strums & Rolls',
    '闷音与制音': 'Mutes & Chokes',
    '拍弦与打击': 'Slaps & Percussion',
    '连奏与表情': 'Legato & Expression',
    '原声吉他 5 位置 × 5 部位琴箱敲击矩阵': 'Acoustic Guitar 5 Positions × 5 Surfaces Body Hit Matrix',
    '5 处琴体位置 × 5 种触击部位（25 种组合），另含 PM 底鼓与拍弦': '5 body positions × 5 striking surfaces (25 combinations), plus PM palm kick & slap',
    '加木房混响': 'Add Room IR',
    '敲击力度': 'Hit Force',
    '就绪 · 点击任意项目试听': 'Ready · Click any item to audition',
    '松开导入曲谱文件': 'Drop score file to import',
    '点击任意卡片单次试听或循环精听，按 Esc 停止或返回。': 'Click any card to audition or loop; press Esc to stop or return.',
    '底层采样库（12 类素材）': 'Raw Sample Banks (12 Families)',
    '正在渲染…': 'Rendering…',
    '准备一弦模型…': 'Preparing 1st-string model…',
    '空白谱格': 'Empty Beat',
    '指板末端与面板同拍': 'Fretboard & Top Slap',
    '没有相邻音': 'No adjacent note',
    '奏法冲突': 'Technique conflict',
    '同品无需滑音': 'Same fret',
    '先取消起音滑入': 'Clear slide-in first',
    '两音间隔过长': 'Notes too far apart',
    '先移除滑出': 'Clear slide-out first',
    '先移除击勾弦': 'Clear H/P first',
    '全曲小节时值完整': 'All bars have complete meter',
    '声学木节拍器已开启': 'Acoustic wood metronome enabled',
    '节拍器已关闭': 'Metronome off',
    '1 小节预备拍已开启': '1-bar count-in enabled',
    '预备拍已关闭': 'Count-in off',
    '循环渐加速已关闭': 'Speed Trainer disabled',
    '至少保留一条轨道': 'At least one track is required',
    '当前列没有音符': 'No notes on current beat',
    '指板录入已开启，点击品位写入当前列。': 'Fretboard input on — click frets to write at cursor.',
    '指板现在只试听。': 'Fretboard audition-only mode.',
    '已生成 48 kHz 立体声 WAV。': 'Exported 48 kHz stereo WAV.',
    '已保存工程文件。': 'Project file saved.',
    '已导出多轨 MIDI 文件。': 'Exported multi-track MIDI file.',
    '已导出多轨 MusicXML 4.0，可直接用 Guitar Pro 7/8、MuseScore 4、Dorico 打开。': 'Exported multi-track MusicXML 4.0 (compatible with GP7/8, MuseScore 4, Dorico).',
    '已开启谱架只读锁（PageUp / PageDown 翻页）': 'Music Stand Lock enabled (PageUp / PageDown to turn pages)',
    '已解除谱架只读锁': 'Music Stand Lock released',
    '已移除对照音轨': 'Reference audio track removed',
    '先用 Ctrl+C 复制小节': 'Copy bars first with Ctrl+C',
    '最多 5000 小节': 'Maximum 5000 bars',
    '调弦或变调夹不同，无法直接粘贴指法': 'Tuning or capo mismatch — cannot paste directly',

    // Dialog buttons
    '取消': 'Cancel',
    '确定': 'OK',
    '知道了': 'Got it',
    '应用': 'Apply',
    '关闭': 'Close',
    '恢复': 'Restore',
    '忽略': 'Dismiss',
    '导入曲谱': 'Import Score',
    '删除轨道': 'Delete Track'
  };

  // Attribute-level dictionary (title / aria-label) for 100% English shell coverage
  const ATTR_ZH_TO_EN = {
    '弦木': 'Genmu',
    '主菜单': 'Main Menu',
    '打开我的曲谱库与工作台': 'Open My Library & Workbench',
    '单吉他指弹示范曲': 'Solo fingerstyle guitar demo',
    '双吉他与拍箱多轨示范曲': 'Multi-track duo guitar & body percussion demo',
    '在新标签中创建空白曲谱 (Ctrl+N)': 'Create a new blank score tab (Ctrl+N)',
    '导入 GP / MusicXML / 弦木工程 (Ctrl+O)': 'Import GP / MusicXML / Genmu project (Ctrl+O)',
    '保存到曲谱库或原地保存工程 (Ctrl+S)': 'Save to library or in-place (Ctrl+S)',
    '另存工程到指定磁盘路径 (Ctrl+Shift+S)': 'Save project to disk as… (Ctrl+Shift+S)',
    '导出 48 kHz 立体声 WAV': 'Export 48 kHz stereo WAV',
    '按轨分别导出 WAV': 'Export per-track WAV stems',
    '导出当前小节或选区': 'Export current bar or selection WAV',
    '导出 .genmu.json 曲谱工程文件用于分享或备份': 'Export .genmu.json project file for sharing or backup',
    '导出 Guitar Pro 7/8 (.gp) 文件（含功能降级说明）': 'Export Guitar Pro 7/8 (.gp) with compatibility notice',
    '导出 MusicXML 4.0': 'Export MusicXML 4.0',
    '导出多轨 MIDI': 'Export multi-track MIDI',
    '打印或导出 PDF (Ctrl+P)': 'Print or export PDF (Ctrl+P)',
    '撤销 (Ctrl+Z)': 'Undo (Ctrl+Z)',
    '重做 (Ctrl+Y)': 'Redo (Ctrl+Y)',
    '替换当前列为休止符，再次点击移除 (R)': 'Toggle rest on current beat (R)',
    '插入一列 (Insert)': 'Insert beat column (Insert)',
    '删除并前移 (Shift+Del)': 'Delete beat and shift left (Shift+Del)',
    '只清空这一列，保留后面的拍点': 'Clear current beat only without shifting following beats',
    '擦除当前音符或敲击 (Del)': 'Erase current note or hit (Del)',
    '在后面插入新小节（全轨同步）': 'Insert new bar after current (all tracks)',
    '复制当前小节（全轨同步）': 'Duplicate current bar (all tracks)',
    '删除当前小节（全轨同步）': 'Delete current bar (all tracks)',
    '设置小节拍号': 'Set bar time signature',
    '设置轨道调弦与变调夹': 'Set track tuning and capo',
    '在当前小节中途换变调夹或设置蜘蛛变调夹': 'Set mid-song capo or spider capo at current bar',
    '设置段落名、反复线与速度': 'Edit rehearsal section, repeats, and tempo',
    '可视化和弦指法库': 'Visual chord diagram library',
    '跳到下一个缺拍或超拍小节 (F8)': 'Jump to next bar with meter issue (F8)',
    '查看六线谱符号说明': 'View tablature notation legend',
    '同时显示标准五线谱与六线谱': 'Show standard treble staff alongside TAB',
    '多轨总谱垂直对齐显示': 'Display all tracks aligned in Grand Score view',
    '切换乐谱记号风格：标准 GP 记号 / 日系指弹记号': 'Switch notation style: Standard GP / Japanese Fingerstyle',
    '切换标准 GP 记号 / 日系指弹记号': 'Switch Standard GP / Japanese Fingerstyle Notation',
    '切换相对夹位品数 / 真实指板绝对品数': 'Toggle relative capo frets vs. physical absolute frets',
    '在乐谱下方切换力度编辑条': 'Toggle velocity editing lane below score',
    '播放时自动跟随乐谱；滑动谱面自动切为自由浏览': 'Auto-follow score during playback; scroll freely to detach',
    '切换界面明暗主题（暗 / 亮 / 自动）': 'Switch UI theme (Dark / Light / Auto)',
    '谱纸主题': 'Score Paper Theme',
    '切换谱纸颜色': 'Switch score paper color',
    '切换界面语言 (中文 / English)': 'Switch interface language (中文 / English)',
    '命令面板 (Ctrl+K)': 'Command Palette (Ctrl+K)',
    '使用帮助与快捷键': 'Help & keyboard shortcuts',
    '曲名': 'Score Title',
    '点击修改曲名': 'Click to edit score title',
    '工作模式': 'Workspace Mode',
    '我的曲谱库与工作台主页': 'My Library & Home Workbench',
    '收起侧栏专注读谱': 'Collapse sidebars for focus reading',
    '技巧与音效全览': 'Techniques & Sound Showcase',
    '面板布局切换': 'Panel Layout Toggles',
    '切换左侧记号面板 (Ctrl+B)': 'Toggle left notation palette (Ctrl+B)',
    '切换左侧记号面板': 'Toggle left notation palette',
    '切换底部抽屉：概览 / 混音 / 指板 (Ctrl+J)': 'Toggle bottom drawer: Overview / Mixer / Fretboard (Ctrl+J)',
    '切换底部抽屉': 'Toggle bottom drawer',
    '切换右侧属性栏 (Ctrl+I)': 'Toggle right inspector (Ctrl+I)',
    '切换右侧属性栏': 'Toggle right inspector',
    '窗口控制': 'Window Controls',
    '最小化': 'Minimize',
    '最大化': 'Maximize',
    '关闭': 'Close',
    '上一张曲谱 (Alt + [)': 'Previous score tab (Alt + [)',
    '已打开的曲谱': 'Open Scores',
    '下一张曲谱 (Alt + ])': 'Next score tab (Alt + ])',
    '新建曲谱': 'New Score',
    '当前曲谱': 'Active Score',
    '回到开头': 'Jump to beginning',
    '停止并回到选区起点或曲首': 'Stop and return to selection start or beginning',
    '播放 / 暂停（空格）': 'Play / Pause (Space)',
    '循环播放选区或全曲 (Shift+L)': 'Loop selection or full song (Shift+L)',
    '小节 · 拍 · 拍内刻度与速度': 'Bar · Beat · Tick & Tempo',
    '减速': 'Decrease BPM',
    '每分钟节拍数': 'Beats per minute (BPM)',
    '加速': 'Increase BPM',
    '恢复曲谱原速 (100%)': 'Restore original tempo (100%)',
    '每分钟 60 拍': '60 BPM',
    '每分钟 92 拍': '92 BPM',
    '循环播放时每遍自动提速练琴': 'Auto-increment tempo on each loop pass',
    '开关声学木节拍器': 'Toggle acoustic wood metronome',
    '播放前自动打 1 小节预备拍': 'Play 1-bar count-in before playback',
    '播放进度': 'Playback Progress',
    '静音': 'Mute',
    '监听音量': 'Monitor Volume',
    '监听电平': 'Output Level Meter',
    '撤销 Ctrl+Z': 'Undo (Ctrl+Z)',
    '重做 Ctrl+Y': 'Redo (Ctrl+Y)',
    '切换单页 / 双页对开 / 连续流式排版': 'Switch Page / 2-Page Spread / Flow layout',
    '谱面缩放': 'Score Zoom',
    '谱面缩放比例': 'Score zoom percentage',
    '录入时值': 'Entry Duration',
    '新音符默认时值与光标步长': 'Default note duration & cursor step',
    '每页小节数': 'Bars per Page',
    '全曲六线谱': 'Full Score Tablature',
    '工作台主页': 'Home Workbench',
    '搜索曲谱': 'Search Scores',
    '排序方式': 'Sort Order',
    '点击或拖入曲谱文件': 'Click or drop a score file',
    '启动时默认界面': 'Default Startup View',
    '试听力度': 'Audition Velocity',
    '木房混响干湿': 'Wood Room Reverb Mix',
    '切换自然延音与跨弦共振': 'Toggle natural sustain & sympathetic resonance',
    '搜索技巧': 'Search Techniques',
    '开启后让原始样本经过当前木房混响监听': 'Route raw samples through wood room reverb',
    '指弹技巧与时值面板': 'Fingerstyle Techniques & Duration Palette',
    '乐谱编辑区': 'Score Editor Viewport',
    '重新跟随当前播放位置': 'Re-follow active playhead',
    '降低一品': 'Lower by 1 fret',
    '品位': 'Fret Number',
    '升高一品': 'Raise by 1 fret',
    '当前弦音符时长': 'Current string note duration',
    '轻压琴桥旁的弦，保留品位音高': 'Lightly palm-mute near bridge while keeping pitch',
    '0 为跟随声部自动演奏，1–127 指定当前弦力度': '0 = auto voice balance, 1–127 = explicit string velocity',
    '当前弦拨弦触点。最左端跟随手法，0 为纯指肚，100 为纯指甲。': 'Plucking contact: far left = Auto, 0 = pure flesh, 100 = pure nail.',
    '当前音的指甲参与程度': 'Nail brightness ratio for current note',
    '接下一音': 'Link to Next Note',
    '连接到同弦的下一个音符': 'Connect to next note on the same string',
    '按弦后自然揉弦，作用于当前音符': 'Apply left-hand vibrato to current note',
    '切换所选单根弦的制音，保留品位': 'Toggle dead note (×) on selected string',
    '人工泛音': 'A.H. Harmonic',
    '音符记谱与左右手指法': 'Note notation & LH/RH fingering',
    '单音与拍点演绎微调': 'Per-note & beat playback voicing',
    '轨道配置、琴体声学与拍箱混音': 'Track setup, body acoustics & percussion mix',
    '全曲空间混响与宏观律动': 'Studio Room & Groove',
    '切换所选音符或当前拍的拍泛音（T.H.），空弦与按品均支持，再点取消': 'Toggle tapped harmonic (T.H.) on selected note or beat (supports open & fretted strings); click again to clear',
    '当前弦松指或制音时的包络收尾时长。0 为自动判断，8–350 ms 指定释放时长。': 'Release damping taper when lifting or muting (0 = Auto, 8–350 ms explicit)',
    '当前音的释放时长': 'Release taper duration for current note',
    '当前弦拨弦位置。最左端跟随手法，0 为靠近琴桥（明亮紧致），100 为靠近指板（温润圆厚）。': 'Plucking position along string: far left = Auto, 0 = near bridge (bright/tight), 100 = near fingerboard (warm/round).',
    '当前音的拨弦位置': 'Plucking position for current note',
    '清除当前拍的力度、指肚指甲、拨弦位置、释放时长、左手动作、打品、滑音曲线、自动打击层及敲击音色微调，保留所有音高、时值、技巧与指法': 'Clear performance overrides on current beat while keeping all score notes, techniques & fingerings',
    '清除当前轨道全部小节的演绎微调与琴体声学配置，保留所有记谱音符、技巧与指法': 'Clear all performance overrides and body acoustics on current track while keeping all score notes, techniques & fingerings',
    '选择当前吉他轨的琴体共鸣与频响预设': 'Select guitar body resonance & voicing preset for this track',
    '调节琴体低中频箱体共鸣（50 为默认均衡）': 'Adjust low-mid body cavity warmth (50 = neutral)',
    '调节云杉面板高频明亮度与瞬态空气感（50 为默认均衡）': 'Adjust spruce top high-frequency brightness & air (50 = neutral)',
    '调节音孔空气腔与共鸣室深度（50 为默认均衡）': 'Adjust soundhole air chamber resonance depth (50 = neutral)',
    '调节拨弦与拍箱激发其他空弦的跨弦耦合强度（50 为默认均衡）': 'Adjust sympathetic cross-string coupling intensity (50 = neutral)',
    '选中单音，左手按品，右手在高 12 品处轻触并拨响。再点恢复。': 'Artificial harmonic: fret with left hand, touch +12 frets above.',
    '当前列的 5、7、12、19 品转为拍泛音，再点取消': 'Convert 5/7/12/19 frets on beat to tapped harmonics',
    '滑入起点': 'Slide-In Origin',
    '从低品或高品滑入当前音，落点不再拨弦': 'Slide into current note from below or above',
    '左手动作': 'Left-Hand Action',
    '当前音结束时左手的动作': 'Left-hand release behavior when note ends',
    '单音打品': 'Per-Note Fret Buzz',
    '连滑请在起点选择，设置随工程保存': 'Select slide start for legato slides; saved with project',
    '和弦指法': 'Chord Fingering',
    '指甲近乎同时打响各弦，再点关闭': 'Nail attack (AM) striking strings together',
    '指甲从低音弦向高音弦快速扫响，再点切换为普通下扫': 'Downward nail brush attack (AM↓)',
    '指甲从高音弦向低音弦快速上扫击弦': 'Upward nail brush attack (AM↑)',
    '设置 AM 轻触 / 靠琴桥 / 闷高音声学修饰': 'Configure AM Glance / Near Bridge / Mute High modifiers',
    '在休止、敲击或空白拍静音切断前音延音；在休止拍再点改为续响': 'Silent string stop on rest/hit/empty beats; click again on rest to keep ringing',
    '扫弦与琶音展开速度': 'Strum & arpeggio spread speed',
    '调节下扫、上扫或波浪琶音的各弦展开时长': 'Adjust strum or arpeggio spread duration across strings',
    '将本列滑音作为轻盈快速的装饰连滑演奏': 'Play slide as a quick ornamental grace slide',
    '编辑当前拍文字标注 (Shift+T)': 'Edit beat text annotation (Shift+T)',
    '清除当前拍文字标注': 'Clear beat text annotation',
    '自动推算左手按弦指法': 'Automatic left-hand fingering',
    '左手拇指反扣 (T)': 'Left-hand thumb over neck (T)',
    '左手食指 (1)': 'Left-hand index finger (1)',
    '左手中指 (2)': 'Left-hand middle finger (2)',
    '左手无名指 (3)': 'Left-hand ring finger (3)',
    '左手小指 (4)': 'Left-hand pinky finger (4)',
    '自动推算右手拨弦指法': 'Automatic right-hand fingering',
    '右手拇指 (p)': 'Right-hand thumb (p)',
    '右手食指 (i)': 'Right-hand index finger (i)',
    '右手中指 (m)': 'Right-hand middle finger (m)',
    '右手无名指 (a)': 'Right-hand ring finger (a)',
    '右手小指 (c)': 'Right-hand pinky finger (c)',
    '上一拍': 'Previous Beat',
    '下一拍': 'Next Beat',
    '切换指板显示品数 (15 / 20 / 24+ 品)': 'Cycle fretboard range (15 / 20 / 24+ frets)',
    '折叠变调夹后方无效品位，为有效品位留出更大空间': 'Fold dead frets behind capo for wider playable cells',
    '开启后，点指板直接录入或再次点击移除，右键可擦除': 'Enable fretboard input: click to write or toggle off, right-click to erase',
    '录入单音后自动前进一拍（关闭时可在同一拍叠录和弦）': 'Advance to next beat after each note (off: stack chord notes on current beat)',
    '拍击指板末端与面板并止弦。空格位默认使用 4–6 弦。': 'Slap fretboard end & soundboard (empty beat defaults to strings 4–6)',
    'Thumb Attack · 拇指侧面打六弦碰品，保留其余弦上的旋律': 'Thumb Attack: side of thumb slaps 6th string while keeping melody',
    '把本列改成轻闷扫，空格位默认上扫低音弦。再次点击恢复正常力度。': 'Convert beat to light muted return brush',
    '小轮扫': 'Rasgueado Roll',
    '选择一列和弦。按所选弦组的跨度轮扫。前指擦过，逐弦离指后放响。': 'Fingerstyle rasgueado roll across chord strings',
    '保持音高与力度，临时去掉本列轮扫并试听': 'Audition beat without rasgueado roll',
    '滑音落点': 'Slide Landing',
    '设置所选弦的滑音落点。选中其它弦时，作用于本列所有滑弦。': 'Set slide landing mode (legato vs. re-pick)',
    '作用于本列有滑音的琴弦，选择滑音起点可编辑': 'Slide velocity curve (edit on slide start note)',
    '滑动用时': 'Slide Duration',
    '滑动用时，最长受两音间隔限制': 'Slide travel time (clamped by note spacing)',
    '只试听本列有滑音的弦及其目标音': 'Audition only sliding strings and their targets',
    '敲击类型': 'Body Hit Type',
    '给当前列添加敲击': 'Add acoustic body hit to current beat',
    '选择琴箱位置、接触部位和力度': 'Configure body strike position, surface, and force',
    '控制制音/闷音/拍弦/AM 自动生成的拍弦与琴体响应层强度；0% 可关闭自动打击层避免与显式敲击叠响': 'Scale auto-generated slap/body layer on muted/dead/slap/AM strokes (0% suppresses double-hit overlap)',
    '一键关闭或恢复当前拍的自动打击层': 'Toggle auto-generated percussion layer for current beat',
    '当前拍自动打击层比例': 'Current beat auto-percussion layer level',
    '开关拍箱轨': 'Toggle body percussion layer',
    '把未指定手法的 body hit 暂按掌根敲音孔上方演奏': 'Play unspecified body hits as palm-heel kick (PM)',
    '拍箱轨音量': 'Body Percussion Volume',
    '恢复全曲音色默认值': 'Reset all tone settings to defaults',
    '按弦位推算延音，加入弦与琴体之间的共振': 'Model sympathetic string and body resonance',
    '仅影响已选随力度、轻碰或突出的音符。左端关闭。拍泛音的撞击独立调节。': 'Global fret buzz intensity (affects notes with buzz enabled)',
    '自然打品': 'Natural Fret Buzz',
    '分析相邻音高、重复伴奏和跨弦走向。0 保留谱面与原有强弱，手动单音力度优先。': 'Automatic melody voice emphasis (0 = literal score dynamics)',
    '旋律突出': 'Melody Focus',
    '缠弦滑音与贴弦换把的摩擦，随自然延音与共振启用': 'Wound-string slide and shift squeak',
    '数值越高，琴桥附近压得越紧，尾音越短。只影响有音高的闷弦。': 'Higher values press tighter near bridge for shorter palm-mute decay',
    '闷弦压力': 'Palm-Mute Pressure',
    '分解和弦、拇指连拨与旋律的轻重和先后。配合演奏变化使用。': 'Phrase dynamics across arpeggios and melody lines',
    '乐句起伏': 'Phrase Arc',
    '让相邻的音一起略赶或稍松，随乐句、速度和音符密度变化。0 回到谱面拍点，保留扫弦和拇指等手势。': 'Subtle rhythmic push-and-pull micro-timing (0 = strict grid)',
    '拍点松紧': 'Timing Feel',
    '指弹同一列时，低音先起，其他手指紧随。0 关闭额外时间差。和扫弦、拍泛音分开。': 'Slight thumb bass lead before treble fingers on simultaneous plucks',
    '拇指先行': 'Thumb Lead',
    '连续四次以上、间距为十六分音符的交替扫弦。0 保留基本演奏变化，关闭连续摆手带来的松紧。': 'Natural groove for continuous 16th-note alternating strums',
    '连扫律动': 'Strum Flow',
    '十六分交替扫弦中，突出每组第一下的弦音，小节开头更重。随连扫律动和演奏变化生效。调到 0 关闭额外重音。': 'Accent first stroke of each 16th-note strum group',
    '连扫首音': 'Downbeat Accent',
    '掌根敲击音孔上方。0 关闭，33% 为默认值，独立于指板拍、AM 和拍泛音。': 'Palm-heel kick above soundhole (0 = off, 33% = default)',
    '只复位 PM 底鼓': 'Reset PM kick to 33%',
    'PM 底鼓': 'PM Palm Kick',
    '拍后或连续闷扫的回扫力度。默认随音间距变化，越密越轻。': 'Return brush level on muted strums',
    '闷扫回程': 'Muted Return',
    '调节拍泛音时手拍中琴体及弦撞击品丝的力度': 'Body and fret impact level for tapped harmonics',
    '只调 AM 的落指撞击声，保留拨响的音高和制音动作': 'Contact click intensity for nail attacks (AM)',
    '底部工作抽屉': 'Bottom Workspace Drawer',
    '底部工作区标签': 'Bottom Drawer Tabs',
    '收起底部抽屉 (Ctrl+J)': 'Close bottom drawer (Ctrl+J)',
    '收起底部抽屉': 'Close bottom drawer',
    '跳到小节': 'Jump to Bar',
    '输入小节号定位': 'Enter bar number to jump',
    '切换乐段': 'Switch Section',
    '从当前乐段开头试听到段尾': 'Audition current section from start to end',
    '选中当前小节，或清除选区 (Esc)': 'Select current bar or clear selection (Esc)',
    '选区起始小节': 'Selection Start Bar',
    '起始小节，包含本小节': 'Start bar (inclusive)',
    '选区结束小节': 'Selection End Bar',
    '结束小节，包含本小节': 'End bar (inclusive)',
    '试听所选小节 (Shift+空格)': 'Play selected bars (Shift+Space)',
    '单击定位，拖动选择小节，Shift + 单击扩展选区': 'Click to seek, drag to select bars, Shift+Click to extend',
    '全曲力度概览，左右键定位，按住 Shift 扩展选区': 'Song velocity overview: arrow keys seek, Shift extends range',
    '多轨混音器': 'Multi-Track Mixer',
    '收起虚拟指板 (F)': 'Collapse virtual fretboard (F)',
    '切换 12 品 / 24 品': 'Switch 12 / 24 frets',
    '开启后，点指板会把音符写到当前列': 'When enabled, clicking frets writes notes at cursor',
    '试听当前列及敲击 (Enter)': 'Audition current beat & hits (Enter)',
    '状态栏': 'Status Bar',
    '上一个问题小节 (Shift+F8)': 'Previous problem bar (Shift+F8)',
    '上一个问题小节': 'Previous problem bar',
    '下一个问题小节 (F8)': 'Next problem bar (F8)',
    '下一个问题小节': 'Next problem bar',
    '底部面板快捷切换': 'Bottom Drawer Quick Toggles',
    '切换全曲概览 (G)': 'Toggle Song Overview (G)',
    '切换多轨混音 (M)': 'Toggle Multi-Track Mixer (M)',
    '切换虚拟指板 (F)': 'Toggle Virtual Fretboard (F)',
    '切换对照音轨': 'Toggle Audio Sync Track',
    '打开命令面板 (Ctrl+K)': 'Open Command Palette (Ctrl+K)',
    '点击修改小节拍号': 'Click to edit time signature'
  };

  const EN_TO_ZH = Object.fromEntries(Object.entries(ZH_TO_EN).map(([zh, en]) => [en, zh]));

  // Keep original Chinese text for any translated text node / attribute so toggling back is lossless
  const origText = new WeakMap();
  const origPlaceholder = new WeakMap();
  const origTitle = new WeakMap();
  const origAriaLabel = new WeakMap();
  const HAS_CJK = /[\u4e00-\u9fff]/;

  let currentLang = detectInitialLang();
  const listeners = new Set();

  function detectInitialLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch (_) {}
    if (typeof navigator !== 'undefined' && navigator.language) {
      return !/^zh\b/i.test(navigator.language) ? 'en' : 'zh';
    }
    return 'zh';
  }

  function translateText(text, lang = currentLang) {
    if (!text || typeof text !== 'string') return text;
    const trimmed = text.trim();
    if (!trimmed) return text;
    if (lang === 'en') {
      if (ZH_TO_EN[trimmed]) return text.replace(trimmed, ZH_TO_EN[trimmed]);
      // Dynamic patterns
      const mBar = trimmed.match(/^第\s*(\d+)\s*小节\s*·\s*(\d+)\s*弦$/);
      if (mBar) return 'Bar ' + mBar[1] + ' · String ' + mBar[2];
      const mSF = trimmed.match(/^(\d+)\s*弦\s*·\s*(\d+)\s*品$/);
      if (mSF) return 'Str ' + mSF[1] + ' · Fret ' + mSF[2];
      const mFP = trimmed.match(/^(\d+)\s*品\s*·\s*(.+)$/);
      if (mFP) return 'Fret ' + mFP[1] + ' · ' + mFP[2];
      const mSV = trimmed.match(/^(\d+)\s*弦\s*·\s*单音力度$/);
      if (mSV) return 'Str ' + mSV[1] + ' · Note Vel';
      const mBZ = trimmed.match(/^(\d+)\s*弦\s*·\s*打品$/);
      if (mBZ) return 'Str ' + mBZ[1] + ' · Buzz';
      const mStd = trimmed.match(/^标准调弦\s+(.+)$/);
      if (mStd) return 'Standard ' + mStd[1];
      const mBase = trimmed.match(/^原速\s+(\d+)$/);
      if (mBase) return 'Orig ' + mBase[1];
      const mTrk = trimmed.match(/^(\d+)\s*轨$/);
      if (mTrk) return mTrk[1] + (mTrk[1] === '1' ? ' Track' : ' Tracks');
      const mCapo = trimmed.match(/^变调夹\s*(\d+)\s*品$/);
      if (mCapo) return 'Capo ' + mCapo[1];
      const mShow = trimmed.match(/^显示\s*(\d+)\s*\/\s*(\d+)\s*项技巧$/);
      if (mShow) return 'Showing ' + mShow[1] + ' / ' + mShow[2] + ' techniques';
      const mPanL = trimmed.match(/^左\s*L(\d+)$/);
      if (mPanL) return 'Left L' + mPanL[1];
      const mPanR = trimmed.match(/^右\s*R(\d+)$/);
      if (mPanR) return 'Right R' + mPanR[1];
      const mCopy = trimmed.match(/^已复制\s*(\d+)\s*小节，Ctrl\+V 插入当前小节之后$/);
      if (mCopy) return 'Copied ' + mCopy[1] + ' bar(s) — press Ctrl+V to insert after current bar';
      const mSel = trimmed.match(/^已选\s*(\d+)\s*小节\s+([\d.]+)\s*秒$/);
      if (mSel) return 'Selected ' + mSel[1] + ' bar(s) · ' + mSel[2] + ' s';
      const mAddTr = trimmed.match(/^已添加轨道：(.+)$/);
      if (mAddTr) return 'Added track: ' + mAddTr[1];
      const mPreset = trimmed.match(/^已切换音色预设：(.+)$/);
      if (mPreset) return 'Sound preset: ' + (ZH_TO_EN[mPreset[1]] || mPreset[1]);
      const mCapoBlk = trimmed.match(/^该弦已夹在\s*(\d+)\s*品，不可按夹子后方品位$/);
      if (mCapoBlk) return 'String clamped at fret ' + mCapoBlk[1] + ' — cannot fret behind capo';
      if (/^(?:缺\s*[\d.]+\s*拍|[超多]\s*[\d.]+\s*拍|时值重叠|拍点重叠)/.test(trimmed)) {
        return trimmed.split(/\s*·\s*/).map(part => {
          const ml = part.match(/^缺\s*([\d.]+)\s*拍$/);
          if (ml) return 'Short ' + ml[1] + (ml[1] === '1' ? ' beat' : ' beats');
          const mo = part.match(/^[超多]\s*([\d.]+)\s*拍$/);
          if (mo) return 'Over ' + mo[1] + (mo[1] === '1' ? ' beat' : ' beats');
          if (/^(?:时值重叠|拍点重叠)$/.test(part)) return 'Duration overlap';
          return part;
        }).join(' · ');
      }
      const mSpd = trimmed.match(/^渐加速\s+(\d+%\s*→\s*\d+%)$/);
      if (mSpd) return 'Speed ' + mSpd[1];
      if (ATTR_ZH_TO_EN[trimmed]) return text.replace(trimmed, ATTR_ZH_TO_EN[trimmed]);
      return text;
    } else {
      if (EN_TO_ZH[trimmed]) return text.replace(trimmed, EN_TO_ZH[trimmed]);
      return text;
    }
  }

  function translateAttr(val, lang) {
    if (!val || typeof val !== 'string') return val;
    const trimmed = val.trim();
    if (!trimmed) return val;
    if (lang === 'en') {
      if (ATTR_ZH_TO_EN[trimmed]) return ATTR_ZH_TO_EN[trimmed];
      if (ZH_TO_EN[trimmed]) return ZH_TO_EN[trimmed];
      const mClose = trimmed.match(/^关闭\s+(.+)$/);
      if (mClose) return 'Close ' + mClose[1];
      return translateText(val, 'en');
    }
    return val;
  }

  function applyAttrI18n(el, attrName, store, lang) {
    const cur = el.getAttribute(attrName);
    if (cur == null || !cur.trim()) return;
    if (lang === 'en') {
      if (HAS_CJK.test(cur)) {
        const translated = translateAttr(cur, 'en');
        if (translated !== cur) {
          store.set(el, cur);
          el.setAttribute(attrName, translated);
        }
      }
    } else if (store.has(el)) {
      const orig = store.get(el);
      const expectedEn = translateAttr(orig, 'en');
      if (cur === expectedEn) {
        el.setAttribute(attrName, orig);
      }
    }
  }

  function walkAndApply(root, lang) {
    if (!root || typeof document === 'undefined') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName)) continue;
      if (parent.closest('.scSvg')) continue; // Keep SVG notation glyphs intact
      if (!origText.has(node)) {
        const raw = node.nodeValue;
        if (raw && raw.trim() && (ZH_TO_EN[raw.trim()] || /^第\s*\d+\s*小节|^(\d+)\s*(轨|弦\s*·|品\s*·)|^显示\s*\d+|^标准调弦\s+|^原速\s+\d+|^(左\s*L|右\s*R)\d+$/.test(raw.trim()))) {
          origText.set(node, raw);
        }
      }
      if (origText.has(node)) {
        const base = origText.get(node);
        node.nodeValue = lang === 'zh' ? base : translateText(base, 'en');
      }
    }
    root.querySelectorAll('input[placeholder]').forEach(inp => {
      if (!origPlaceholder.has(inp)) origPlaceholder.set(inp, inp.placeholder);
      const base = origPlaceholder.get(inp);
      if (lang === 'zh') inp.placeholder = base;
      else if (base === '曲名') inp.placeholder = 'Score Title';
      else if (base === '搜索曲名…') inp.placeholder = 'Search scores…';
      else if (base === '搜索技巧、符号、曲目…') inp.placeholder = 'Search techniques, symbols…';
      else if (base === '钢弦吉他') inp.placeholder = 'Steel Guitar';
    });
    root.querySelectorAll('optgroup[label]').forEach(og => {
      if (!og.dataset.origLabel) og.dataset.origLabel = og.getAttribute('label') || '';
      const base = og.dataset.origLabel;
      og.setAttribute('label', lang === 'zh' ? base : (ZH_TO_EN[base] || base));
    });
    const elems = root.querySelectorAll('[title], [aria-label]');
    for (let i = 0; i < elems.length; i++) {
      const el = elems[i];
      if (el.closest('.scSvg')) continue;
      if (el.hasAttribute('title')) applyAttrI18n(el, 'title', origTitle, lang);
      if (el.hasAttribute('aria-label')) applyAttrI18n(el, 'aria-label', origAriaLabel, lang);
    }
  }

  function applyDOM(root = typeof document !== 'undefined' ? document.body : null) {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
    document.documentElement.dataset.lang = currentLang;
    if (typeof scoreTabs === 'undefined' || !scoreTabs) {
      document.title = currentLang === 'en' ? 'Genmu — Acoustic Fingerstyle Guitar Studio' : '弦木 · 原声指弹吉他工坊';
    }
    walkAndApply(root, currentLang);
    const btn = document.getElementById('langBtn');
    if (btn) {
      const span = btn.querySelector('span');
      const label = currentLang === 'zh' ? '语言：中文 / English' : 'Language: English / 中文';
      if (span) span.textContent = label;
      else btn.textContent = label;
      btn.title = currentLang === 'zh' ? 'Switch interface to English' : '切换为简体中文界面';
    }
  }

  function setLang(lang) {
    const next = lang === 'en' ? 'en' : 'zh';
    if (next === currentLang && document.documentElement.dataset.lang === next) return next;
    currentLang = next;
    try { localStorage.setItem(STORAGE_KEY, currentLang); } catch (_) {}
    applyDOM();
    listeners.forEach(fn => { try { fn(currentLang); } catch (_) {} });
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('genmu:langchange', { detail: { lang: currentLang } }));
    }
    return currentLang;
  }

  function toggleLang() {
    return setLang(currentLang === 'zh' ? 'en' : 'zh');
  }

  function t(zhText) {
    return currentLang === 'zh' ? zhText : translateText(zhText, 'en');
  }

  const api = {
    getLang: () => currentLang,
    setLang,
    toggleLang,
    t,
    applyDOM,
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    locales: ['zh', 'en']
  };

  global.GenmuI18n = api;
})(typeof window !== 'undefined' ? window : globalThis);
