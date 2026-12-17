import React from 'react';
import {
  ArrowRight,
  Download,
  ChevronDown,
  CircleHelp,
  Clock3,
  Info,
  Layers3,
  ShieldCheck,
} from 'lucide-react';

import './metric-dictionary.css';
import dictionaryMarkdown from '@shared/dashboard-metric-dictionary.md?raw';

function downloadDictionary(): void {
  const url = URL.createObjectURL(new Blob([dictionaryMarkdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = '示例售后运营看板_标准口径字典_Agent版.md';
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}


interface MetricDictionaryPageProps {
  openWeeklyDashboard: () => void;
  openReturnRateDashboard: () => void;
}

interface MetricFaqItem {
  question: string;
  answer: string;
  location: string;
}

const RELATED_METRICS: MetricFaqItem[] = [
  {
    question: '售后总量和退换货量一样吗？',
    answer: '按统一口径，两者均基于实际进入示例售后仓的退货、换货产品登记条数，不含维修、未发货退款、拒收拦截及赠品配件单独售后。数量随筛选范围变化。',
    location: '分析中心 → 周数据仪表盘 → 顶部指标卡',
  },
  {
    question: '品质退换量是不是所有退换货？',
    answer: '不是。它是退换货量中“退货类型=质量”的记录数，随周次、产品、子型号和平台筛选变化。它是品质退换率的分子，不等同于京东订单口径的品质售后量。',
    location: '分析中心 → 周数据仪表盘 → 顶部指标卡',
  },
  {
    question: '全平台品质退换率的“销量”包含什么？',
    answer: '分母是对应周次及筛选范围的出库销量。全平台汇总京东自营、天猫、抖音等已接入渠道；京东只计自营销量，POP 不参与看板。缺少可用销量时，页面留空，不把缺数当成 0。',
    location: '系统管理 → 数据与销量管理 → 产品 / 子型号销量明细',
  },
  {
    question: '京东品退率的 7 天 / 30 天与“周次”是什么关系？',
    answer: '7天窗口为T-8至T-2，30天窗口为T-31至T-2；页面周次是导出结果的归属周，'
      + '并不表示只统计那一周入仓的退换货。2026 年第 42 周及以前显示保留的历史快照，'
      + '第 43 周起读取按周上传的 7 天或 30 天数据。',
    location: '分析中心 → 品退率曲线 → 周次与统计周期',
  },
  {
    question: '按 SPU 和按 SKU 查看，是同一个数吗？',
    answer: '每个原始SKU独立展示京东导出值；产品仅用于组织曲线和筛选，不计算跨款式SPU平均率。同款式含多个SKU时分别标注SKU编码。',
    location: '分析中心 → 品退率曲线 → 统计维度',
  },
  {
    question: '“较前期下降 18.8%”是下降 18.8 个百分点吗？',
    answer: '不是。卡片的较前期变化是两期比率的相对变化：（本期比率－前期比率）÷ 前期比率；百分点是两期百分比直接相减。若前期比率为 0 或缺失，页面不会计算这个相对变化。',
    location: '分析中心 → 周数据仪表盘 → 品质退换率卡片',
  },
  {
    question: '“超过 2.5% 红线”是退货订单数吗？',
    answer: '不是。它是所选周次、周期及当前可见曲线中，显示值高于2.50%的原始SKU数量。相等不计超过；停追和本周缺失数据不计数。',
    location: '分析中心 → 品退率曲线 → 顶部统计卡',
  },
];

const LocationIllustration: React.FC<{ variant: 'weekly' | 'jd' }> = ({
  variant,
}) => {
  const weekly: boolean = variant === 'weekly';
  const titleId: string = `metric-location-${variant}-title`;
  const descriptionId: string = `metric-location-${variant}-description`;

  return (
    <svg
      viewBox="0 0 900 315"
      role="img"
      aria-labelledby={`${titleId} ${descriptionId}`}
      className="metric-location-image"
    >
      <title id={titleId}>
        {weekly ? '周数据仪表盘的全平台品质退换率位置' : '品退率曲线的京东品退率位置'}
      </title>
      <desc id={descriptionId}>
        {weekly
          ? '左侧分析中心选择周数据仪表盘，顶部第四张指标卡为全平台品质退换率。'
          : '左侧分析中心选择品退率曲线，页面顶部显示京东品退率，可切换七天和三十天。'}
      </desc>
      <rect width="900" height="315" rx="18" fill="#0b1423" />
      <rect width="176" height="315" rx="18" fill="#09111f" />
      <path d="M176 0v315" stroke="#263850" />
      <rect x="20" y="23" width="32" height="32" rx="9" fill="#4f7cff" />
      <text x="63" y="44" fill="#f4f7ff" fontSize="15" fontWeight="700">售后运营系统</text>
      <text x="24" y="93" fill="#7589a9" fontSize="11">分析中心</text>
      <rect x="14" y={weekly ? '105' : '145'} width="148" height="34" rx="7" fill="#233a66" />
      <rect x="14" y={weekly ? '105' : '145'} width="3" height="34" fill="#78a0ff" />
      <text x="26" y="127" fill={weekly ? '#ffffff' : '#a4b5cf'} fontSize="12">周数据仪表盘</text>
      <text x="26" y="167" fill={weekly ? '#a4b5cf' : '#ffffff'} fontSize="12">品退率曲线</text>
      <path d="M176 71h724" stroke="#263850" />
      <text x="205" y="28" fill="#7598ce" fontSize="10" letterSpacing="2">ANALYSIS CENTER</text>
      <text x="205" y="57" fill="#f4f7ff" fontSize="21" fontWeight="700">
        {weekly ? '周数据仪表盘' : '品退率曲线'}
      </text>
      {weekly ? (
        <>
          <rect x="200" y="87" width="675" height="42" rx="8" fill="#142239" stroke="#2c4062" />
          <text x="218" y="113" fill="#aebed4" fontSize="12">周次范围 · 产品 · 子型号 · 平台</text>
          {['售后总量', '退换货量', '品质退换量'].map((label: string, index: number) => (
            <g key={label}>
              <rect x={200 + index * 168} y="151" width="153" height="118" rx="11" fill="#15233a" stroke="#2b3e5e" />
              <text x={215 + index * 168} y="178" fill="#acbed7" fontSize="12">{label}</text>
              <text x={215 + index * 168} y="218" fill="#f4f7ff" fontSize="26">—</text>
              <path d={`M${215 + index * 168} 242h110`} stroke="#314563" />
            </g>
          ))}
          <rect x="704" y="151" width="171" height="118" rx="11" fill="#2a2034" stroke="#ff7388" strokeWidth="2.5" />
          <text x="719" y="178" fill="#f4f7ff" fontSize="12">全平台品质退换率</text>
          <text x="719" y="221" fill="#ffffff" fontSize="28" fontWeight="700">—</text>
          <text x="719" y="247" fill="#c7b5c9" fontSize="10">品质退换量 ÷ 出库销量</text>
          <path d="M784 140v-15h64" fill="none" stroke="#ff8e9e" strokeWidth="2" />
          <rect x="792" y="93" width="82" height="27" rx="13" fill="#ff7287" />
          <text x="807" y="111" fill="#1c2636" fontSize="11" fontWeight="700">看这里</text>
        </>
      ) : (
        <>
          <rect x="200" y="88" width="675" height="66" rx="11" fill="#142239" stroke="#648cff" strokeWidth="2.5" />
          <text x="219" y="115" fill="#ffffff" fontSize="18" fontWeight="700">京东品退率</text>
          <text x="219" y="140" fill="#a7bbd8" fontSize="11">7 天 / 30 天 · SPU / SKU · 按周归属的导出数据</text>
          <rect x="781" y="98" width="77" height="27" rx="13" fill="#8ba8ff" />
          <text x="797" y="116" fill="#10203a" fontSize="11" fontWeight="700">看这里</text>
          <text x="205" y="190" fill="#91a9cd" fontSize="11">统计周期</text>
          <rect x="270" y="172" width="52" height="28" rx="7" fill="#4f7cff" />
          <text x="281" y="191" fill="#fff" fontSize="11">7 天</text>
          <rect x="329" y="172" width="57" height="28" rx="7" fill="#1b2a43" stroke="#344968" />
          <text x="337" y="191" fill="#b8cae4" fontSize="11">30 天</text>
          <text x="417" y="190" fill="#91a9cd" fontSize="11">统计维度 SPU / SKU</text>
          <rect x="200" y="217" width="675" height="65" rx="10" fill="#111e32" stroke="#2c3e59" />
          <path d="M226 259l107-13 105 4 107-17 104 9 96-13 97 7" fill="none" stroke="#75a0ff" strokeWidth="3" />
          <text x="217" y="241" fill="#839ab8" fontSize="10">产品型号品退率周趋势（示意）</text>
        </>
      )}
    </svg>
  );
};

const MetricDictionaryPage: React.FC<MetricDictionaryPageProps> = ({
  openWeeklyDashboard,
  openReturnRateDashboard,
}) => (
  <div className="metric-dictionary light-page">
    <section className="metric-dictionary-download" aria-labelledby="dictionary-download-title">
      <div className="metric-dictionary-download-heading">
        <div>
          <span className="metric-dictionary-step">完整口径 · 随时查阅</span>
          <h2 id="dictionary-download-title">先下载口径字典，让你的 Agent 看懂看板</h2>
          <p>包含指标公式、数据来源、统计周期、同步节奏与取数限制。查数或写报告前，将文件交给你的 Agent，按统一口径解读数据。</p>
        </div>
        <button className="metric-dictionary-download-button" onClick={downloadDictionary}>
          <Download size={18} aria-hidden="true" />下载完整口径字典
        </button>
      </div>
      <ol className="metric-dictionary-download-steps">
        <li><strong>1. 下载文件</strong><span>点击按钮，保存 Markdown（.md）文件；通常可在浏览器下载列表或电脑“下载”文件夹找到。</span></li>
        <li><strong>2. 上传给 Agent</strong><span>打开你常用的 Agent 对话，将下载的文件作为附件上传；无需额外转换格式。</span></li>
        <li><strong>3. 带着范围提问</strong><span>说明要查的周次或月份、平台、产品与款式，并附上数据或提供 Agent 可访问的看板入口。</span></li>
      </ol>
      <div className="metric-dictionary-download-example">
        <strong>可以这样问</strong>
        <p>请先阅读附件口径字典，再分析我提供的看板数据。统计范围为【周次/月、平台、产品、款式】。请按字典解释品质退换率，核对分子分母是否匹配；遇到缺失或异常数据，请说明限制，不自行补数。</p>
      </div>
      <p className="metric-dictionary-download-note">字典用于解释统计规则，不包含实时业务数据，也不会自动授予 Agent 看板访问权限。口径更新后，请重新下载。</p>
    </section>
    <section className="metric-dictionary-contrast" aria-labelledby="metric-contrast-title">
      <div className="metric-dictionary-section-title">
        <span className="metric-dictionary-step">01 / 先看区别</span>
        <h3 id="metric-contrast-title">图2与图3，差在统计时间和订单归属</h3>
      </div>
      <div className="metric-dictionary-contrast-grid">
        <div className="metric-dictionary-contrast-card flow">
          <div className="metric-dictionary-contrast-top"><Clock3 size={19} /><span>发生时间口径</span></div>
          <h4>全平台品质退换率</h4>
          <p>这周实际流入的质量退换货，与这周出库的销量相比。</p>
          <div className="metric-dictionary-timeline">
            <span>早前售出的订单</span><ArrowRight size={15} />
            <strong>本周退换入仓</strong><span>÷ 本周出库</span>
          </div>
        </div>
        <div className="metric-dictionary-contrast-card cohort">
          <div className="metric-dictionary-contrast-top"><Layers3 size={19} /><span>订单归属口径</span></div>
          <h4>京东品退率</h4>
          <p>选定时间窗口内成交并完成的一批订单，后来有多少产生品质售后。</p>
          <div className="metric-dictionary-timeline">
            <strong>7 / 30 天订单</strong><ArrowRight size={15} />
            <span>后续品质售后</span><span>京东导出</span>
          </div>
        </div>
      </div>
      <div className="metric-dictionary-key-point">
        <Info size={18} />
        <span>两项指标的时间窗口与订单归属逻辑不同：周仪表盘的退换货和出库销量不一定是同一批订单，不能拿它直接校验京东品退率。</span>
      </div>
    </section>

    <section className="metric-dictionary-primary" aria-labelledby="weekly-metric-title">
      <div className="metric-dictionary-section-title">
        <span className="metric-dictionary-step">02 / 指标卡片</span>
        <h3 id="weekly-metric-title">全平台品质退换率</h3>
        <p>回答的是：“本周质量退换的流入压力，相对本周出库有多大？”</p>
      </div>
      <div className="metric-dictionary-detail-grid">
        <figure className="metric-dictionary-figure">
          <LocationIllustration variant="weekly" />
          <figcaption>位置示意：分析中心 → 周数据仪表盘 → 顶部第 4 张卡片。悬停卡片还能看到数据口径。</figcaption>
        </figure>
        <div className="metric-dictionary-definition">
          <div className="metric-dictionary-formula"><span>计算方式</span><strong>质量归因的退换货量 <em>÷</em> 同期出库销量</strong></div>
          <dl>
            <div><dt>分子</dt><dd>所选周内发生、进入售后统计的退货或换货记录，且退货类型为“质量”。</dd></div>
            <div><dt>分母</dt><dd>所选周及平台的出库销量；全平台汇总已接入平台，京东只计自营，不计 POP。</dd></div>
            <div><dt>时间</dt><dd>随页面周次范围、产品、子型号、平台筛选变化。退换货可能来自更早售出的订单；问题类型选非质量时分子为 0。</dd></div>
          </dl>
          <div className="metric-dictionary-example">计算示例：606 ÷ 26,639 = 2.27%（示例数值，不是实时数据）。</div>
          <div className="metric-dictionary-confusion">
            <CircleHelp size={17} />
            <span><strong>别混淆：</strong>它不是“这周售出的订单最终退货比例”，也不是所有退换货量 ÷ 销量；只计质量归因的退换货。</span>
          </div>
          <button className="metric-dictionary-open" onClick={openWeeklyDashboard}>
            打开周数据仪表盘 <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </section>

    <section className="metric-dictionary-primary" aria-labelledby="jd-metric-title">
      <div className="metric-dictionary-section-title">
        <span className="metric-dictionary-step">03 / 京东导出指标</span>
        <h3 id="jd-metric-title">京东品退率</h3>
        <p>展示京东自营后台导出的官方指标；7天与30天窗口分别保留，不跨SKU合成。</p>
      </div>
      <div className="metric-dictionary-detail-grid">
        <figure className="metric-dictionary-figure">
          <LocationIllustration variant="jd" />
          <figcaption>位置示意：分析中心 → 品退率曲线 → 京东品退率；可切换 7 / 30 天与 SPU / SKU。</figcaption>
        </figure>
        <div className="metric-dictionary-definition">
          <div className="metric-dictionary-formula">
            <span>业务含义</span>
            <strong>京东官方导出的原始SKU品退率</strong>
          </div>
          <dl>
            <div><dt>来源</dt><dd>读取京东后台导出的 SKU 品退率，不从本系统的周售后明细和周销量重新计算。</dd></div>
            <div><dt>时间</dt><dd>7 / 30 天是导出表的统计窗口；页面所选“周次”用于归属这份数据，不等于当周入仓量。</dd></div>
            <div><dt>维度</dt><dd>SKU为京东原始导出行的官方比率；产品只作分组，不平均、不合成SPU率。</dd></div>
          </dl>
          <div className="metric-dictionary-confusion">
            <CircleHelp size={17} />
            <span><strong>别混淆：</strong>它不等同于周数据仪表盘的品质退换率；2026 年第 42 周及以前为保留的旧快照，第 43 周起读取每周上传的 7 / 30 天数据。</span>
          </div>
          <button className="metric-dictionary-open" onClick={openReturnRateDashboard}>
            打开品退率曲线 <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </section>

    <section className="metric-dictionary-faq" aria-labelledby="metric-faq-title">
      <div className="metric-dictionary-section-title">
        <span className="metric-dictionary-step">04 / 容易弄混的词</span>
        <h3 id="metric-faq-title">常见问题</h3>
        <p>从页面上看到一个词时，可以先在这里确认它算的是什么。</p>
      </div>
      <div className="metric-dictionary-faq-list">
        {RELATED_METRICS.map((item: MetricFaqItem) => (
          <details key={item.question}>
            <summary>
              <ShieldCheck size={17} /><span>{item.question}</span>
              <ChevronDown className="metric-dictionary-expand" size={17} aria-hidden="true" />
            </summary>
            <div className="metric-dictionary-faq-answer"><p>{item.answer}</p><small>在哪里看：{item.location}</small></div>
          </details>
        ))}
      </div>
    </section>
  </div>
);

export default MetricDictionaryPage;
