// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热门板块卡与详情。
 *
 * 板块行是**一行一个按钮**:点进去是板块详情(`eastmoney.board:<BKxxxx>`,K 线 +
 * 成分股),与卡片空白处的整卡打开(进详情)分开。板块没有目录/简况,卡片的
 * `openInstrument` 第三段把行里的板块名带进 header,否则那里只有裸代码 `BKxxxx`。
 *
 * `inflow` / `leader` 在上游缺失时显示占位符,不补 0、不补空板块名。
 *
 * @module dsh-invest-home/client/discover/cards/hot-sectors
 */

import type { ReactElement } from 'react';
import type { HomeCardProps } from '../../../shared/cards.ts';
import type { HomeCardDetailProps } from '../detail-props.ts';
import { optionalRowTargetOf, type RowTarget } from './row-target.ts';
import {
  CardBody,
  DASH,
  formatPct,
  formatSignedAmount,
  numberOf,
  rowsOf,
  stateBlock,
  textOf,
  toneClass,
  translator,
} from './common.tsx';

/** 卡片最多画 6 行。 */
const CARD_ROWS = 6;

/** 详情最多画 100 行(与 dataset 的 limit 上限一致)。 */
const DETAIL_ROWS = 100;

/** 校验后的一行。 */
interface SectorRow {
  readonly code: string;
  /** 只有东财的 `BKxxxx` 有板块详情；第二源的行业聚合没有这个身份。 */
  readonly target?: RowTarget;
  readonly name: string;
  readonly changePct: number;
  readonly leader?: string;
  readonly inflow?: number;
}

/**
 * 把 `ready.value` 收窄成板块行。
 * @param value - dataset 载荷。
 * @returns 可用行;形状不对时 undefined。
 */
function sectorsOf(value: unknown): readonly SectorRow[] | undefined {
  const rows = rowsOf(value);
  if (rows === undefined) return undefined;
  const parsed: SectorRow[] = [];
  for (const row of rows) {
    const code = textOf(row['code']);
    const name = textOf(row['name']);
    const changePct = numberOf(row['changePct']);
    if (code === undefined || name === undefined || changePct === undefined) continue;
    const leader = textOf(row['leader']);
    const inflow = numberOf(row['inflow']);
    const target = optionalRowTargetOf(row);
    parsed.push({
      code,
      ...(target === undefined ? {} : { target }),
      name,
      changePct,
      ...(leader === undefined ? {} : { leader }),
      ...(inflow === undefined ? {} : { inflow }),
    });
  }
  return parsed;
}

/** 板块详情模板(行情插件注册;缺席时模板判定会退回 `index`)。 */
const BOARD_TEMPLATE = 'market:board';

/** 一列板块。 */
function SectorsTable(props: {
  readonly rows: readonly SectorRow[];
  readonly locale?: string;
  openInstrument: HomeCardProps['openInstrument'];
}): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-table" data-table="sectors">
      <div className="dsh-invest-home-cards-head dsh-invest-home-cards-row-sectors">
        <span>{t('card.sectors.name')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.sectors.change')}</span>
        <span className="dsh-invest-home-cards-num">{t('card.sectors.inflow')}</span>
        <span>{t('card.sectors.leader')}</span>
      </div>
      {props.rows.map((row, index) => {
        const body = (
          <>
            <span className="dsh-invest-home-cards-name" title={row.name}>
              {row.name}
              <span className="dsh-invest-home-cards-ticker">{row.code}</span>
            </span>
            <span className={`dsh-invest-home-cards-num dsh-invest-home-cards-pct ${toneClass(row.changePct)}`}>{formatPct(row.changePct)}</span>
            <span className="dsh-invest-home-cards-num">
              {row.inflow === undefined ? DASH : formatSignedAmount(row.inflow, props.locale)}
            </span>
            <span className="dsh-invest-home-cards-reason" title={row.leader ?? DASH}>{row.leader ?? DASH}</span>
          </>
        );
        return row.target === undefined ? (
          <div
            key={row.code}
            className="dsh-invest-home-cards-row dsh-invest-home-cards-row-sectors"
            data-static="true"
            data-sector-code={row.code}
            data-rank={index + 1}
          >
            {body}
          </div>
        ) : (
          <button
            key={row.code}
            type="button"
            className="dsh-invest-home-cards-row dsh-invest-home-cards-row-sectors"
            data-card-interactive="true"
            data-sector-code={row.code}
            data-rank={index + 1}
            onClick={() => { props.openInstrument(row.target!, BOARD_TEMPLATE, row.name); }}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}

/** 卡片 body:板块做成带相对强弱条的自解释行。 */
export function HotSectorsCard(props: HomeCardProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-card" data-home-card="hot-sectors">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const all = sectorsOf(value);
          if (all === undefined || all.length === 0) return stateBlock(t, 'card.empty');
          const rows = all.slice(0, CARD_ROWS);
          const maxAbs = rows.reduce((top, row) => Math.max(top, Math.abs(row.changePct)), 0);
          const leader = rows.reduce((best, row) => (row.changePct > best.changePct ? row : best), rows[0]!);
          // 第二源可能没有主力净流入；没有就整段不画，不把「没有这一格」写成 0。
          const withInflow = rows.filter((row) => row.inflow !== undefined);
          const inflow = withInflow.length === 0
            ? undefined
            : withInflow.reduce((sum, row) => sum + (row.inflow ?? 0), 0);
          return (
            <>
              <div className="dsh-invest-home-cards-sector-summary">
                <span className="dsh-invest-home-cards-up">
                  {t('card.sectors.summary.leader', { name: leader.name, pct: formatPct(leader.changePct) })}
                </span>
                {inflow === undefined ? null : (
                  <span className="dsh-invest-home-cards-sector-summary-inflow">
                    {t('card.sectors.summary.inflow', { amount: formatSignedAmount(inflow, props.locale) })}
                  </span>
                )}
              </div>
              <div className="dsh-invest-home-cards-sector-list">
                {rows.map((row, index) => {
                  const tone = row.changePct > 0 ? 'up' : row.changePct < 0 ? 'down' : 'flat';
                  const ratio = maxAbs > 0 ? Math.min(1, Math.abs(row.changePct) / maxAbs) : 0;
                  const body = (
                    <>
                      <span className="dsh-invest-home-cards-sector-id">
                        <span className="dsh-invest-home-cards-sector-name" title={row.name}>{row.name}</span>
                        <span className="dsh-invest-home-cards-sector-code">{row.code}</span>
                      </span>
                      <span className="dsh-invest-home-cards-sector-bar" aria-hidden="true">
                        <span
                          className="dsh-invest-home-cards-sector-bar-fill"
                          data-tone={tone}
                          style={{ width: `${ratio * 50}%` }}
                        />
                      </span>
                      <span className={`dsh-invest-home-cards-sector-pct ${toneClass(row.changePct)}`}>
                        {formatPct(row.changePct)}
                      </span>
                      <span className="dsh-invest-home-cards-sector-inflow">
                        {row.inflow === undefined ? DASH : formatSignedAmount(row.inflow, props.locale)}
                      </span>
                      <span className="dsh-invest-home-cards-sector-leader" title={row.leader ?? DASH}>
                        {row.leader ?? DASH}
                      </span>
                    </>
                  );
                  return row.target === undefined ? (
                    <div
                      key={row.code}
                      className="dsh-invest-home-cards-sector-row"
                      data-static="true"
                      data-sector-code={row.code}
                      data-rank={index + 1}
                    >
                      {body}
                    </div>
                  ) : (
                    <button
                      key={row.code}
                      type="button"
                      className="dsh-invest-home-cards-sector-row"
                      data-card-interactive="true"
                      data-sector-code={row.code}
                      data-rank={index + 1}
                      onClick={() => { props.openInstrument(row.target!, BOARD_TEMPLATE, row.name); }}
                    >
                      {body}
                    </button>
                  );
                })}
              </div>
            </>
          );
        }}
      />
    </div>
  );
}

/** 详情 body。 */
export function HotSectorsDetail(props: HomeCardDetailProps): ReactElement {
  const t = translator(props.locale);
  return (
    <div className="dsh-invest-home-cards-detail" data-home-card-detail="hot-sectors">
      <CardBody
        locale={props.locale}
        data={props.data}
        ready={(value) => {
          const rows = sectorsOf(value);
          if (rows === undefined || rows.length === 0) return stateBlock(t, 'card.empty');
          return (
            <>
              <p className="dsh-invest-home-cards-caption">{t('card.detail.sectors')}</p>
              <SectorsTable
                rows={rows.slice(0, DETAIL_ROWS)}
                locale={props.locale}
                openInstrument={props.openInstrument}
              />
            </>
          );
        }}
      />
    </div>
  );
}
