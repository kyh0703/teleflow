import type { RefObject } from 'react';
import {
  HEADER_HEIGHT,
  LANE_WIDTH,
  MESSAGE_HEIGHT,
  PADDING,
  PBX_LANE_ID,
  TIMESTAMP_X,
  formatTime,
  getLaneX,
  getRowColor,
  isRegisterAuthChallengeRow,
  resolveRowLaneIds,
  type TimelineGroup,
} from './execution-timeline-model';

interface TimelineDetailProps {
  group: TimelineGroup;
  scrollContainerRef: RefObject<HTMLDivElement>;
  onScroll: () => void;
  onSelectRow: (rowId: string) => void;
}

export function TimelineDetail({
  group,
  scrollContainerRef,
  onScroll,
  onSelectRow,
}: TimelineDetailProps) {
  const svgWidth = group.lanes.length * LANE_WIDTH + 2 * PADDING;
  const svgHeight = HEADER_HEIGHT + group.rows.length * MESSAGE_HEIGHT + PADDING;

  return (
    <div
      ref={scrollContainerRef}
      onScroll={onScroll}
      data-testid="timeline-detail"
      className="min-h-0 flex-1 overflow-auto"
    >
      <svg width={svgWidth} height={svgHeight} className="bg-background">
        <defs>
          <linearGradient id="timeline-flow-blue" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0071e3" />
            <stop offset="100%" stopColor="#0071e3" />
          </linearGradient>
          <linearGradient id="timeline-flow-red" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#b42318" />
            <stop offset="100%" stopColor="#b42318" />
          </linearGradient>
          <marker
            id="arrowhead-blue"
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="2.5"
            orient="auto"
            markerUnits="strokeWidth"
          >
            <polygon points="0 0, 8 2.5, 0 5" fill="#0071e3" />
          </marker>
          <marker
            id="arrowhead-red"
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="2.5"
            orient="auto"
            markerUnits="strokeWidth"
          >
            <polygon points="0 0, 8 2.5, 0 5" fill="#b42318" />
          </marker>
        </defs>

        {group.lanes.map((lane, i) => {
          const x = PADDING + i * LANE_WIDTH + LANE_WIDTH / 2;
          const isPbxLane = lane.kind === 'pbx';
          return (
            <g key={lane.id}>
              <rect
                x={x - 34}
                y={7}
                width={68}
                height={18}
                rx={9}
                fill={isPbxLane ? '#fafafc' : lane.kind === 'peer' ? '#ededf2' : '#f5f5f7'}
                stroke={isPbxLane ? '#d2d2d7' : lane.kind === 'peer' ? '#c7c7cc' : '#d2d2d7'}
              />
              <text
                x={x}
                y={16}
                textAnchor="middle"
                dominantBaseline="middle"
                className={
                  isPbxLane
                    ? 'fill-[#1d1d1f] text-xs font-semibold'
                    : lane.kind === 'peer'
                      ? 'fill-[#424245] text-xs font-medium'
                      : 'fill-[#6e6e73] text-xs font-medium'
                }
              >
                {lane.label}
              </text>
              <line
                x1={x}
                y1={HEADER_HEIGHT}
                x2={x}
                y2={svgHeight - PADDING}
                stroke={isPbxLane ? '#6e6e73' : '#a1a1a6'}
                strokeWidth={isPbxLane ? 1.4 : 1}
                strokeDasharray={isPbxLane ? '6,4' : '4,4'}
                opacity={isPbxLane ? 0.8 : 0.7}
              />
            </g>
          );
        })}

        {group.rows.map((row, i) => {
          const detail = row.sent?.sipMessage || row.received?.sipMessage;
          if (!detail) {
            return null;
          }
          const isRegisterAuthChallenge =
            group.kind === 'register' && isRegisterAuthChallengeRow(group.rows, i);

          const { fromLaneId, toLaneId } = resolveRowLaneIds(row, group.lanes);
          const fromIndex = fromLaneId
            ? group.lanes.findIndex((lane) => lane.id === fromLaneId)
            : -1;
          const toIndex = toLaneId
            ? group.lanes.findIndex((lane) => lane.id === toLaneId)
            : -1;
          if (fromIndex === -1 || toIndex === -1) {
            return null;
          }

          const y = HEADER_HEIGHT + i * MESSAGE_HEIGHT + MESSAGE_HEIGHT / 2;
          const pbxIndex = group.lanes.findIndex((lane) => lane.id === PBX_LANE_ID);
          const pbxX = pbxIndex === -1 ? null : getLaneX(pbxIndex);
          const { stroke, marker } = getRowColor(detail, isRegisterAuthChallenge);
          const fromX = getLaneX(fromIndex);
          const toX = getLaneX(toIndex);
          const labelX = (fromX + toX) / 2;
          const linePath =
            pbxX !== null && Math.min(fromX, toX) < pbxX && Math.max(fromX, toX) > pbxX
              ? `M ${fromX} ${y} L ${pbxX} ${y} L ${toX} ${y}`
              : `M ${fromX} ${y} L ${toX} ${y}`;

          return (
            <g
              key={row.id}
              role="button"
              tabIndex={0}
              aria-label={`${row.label} raw SIP message`}
              className="cursor-pointer"
              onClick={() => onSelectRow(row.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectRow(row.id);
                }
              }}
            >
              <title>Raw SIP message</title>
              <text
                x={TIMESTAMP_X}
                y={y}
                textAnchor="start"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[10px]"
              >
                {formatTime(row.timestamp)}
              </text>

              <path
                d={linePath}
                fill="none"
                stroke={stroke}
                strokeWidth={1.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.45}
              />
              <path
                d={linePath}
                fill="none"
                stroke={stroke}
                strokeWidth={1.9}
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd={marker}
              />

              <text
                x={labelX}
                y={y - (row.meta ? 7 : 2)}
                textAnchor="middle"
                className="fill-foreground text-[10px] font-semibold"
              >
                {row.label}
              </text>
              {row.meta ? (
                <text
                  x={labelX}
                  y={y + 5}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[8px]"
                >
                  {row.meta}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
