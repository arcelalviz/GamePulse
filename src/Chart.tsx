import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Metric, Sample } from './types';
import { time } from './types';
echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
const names: Partial<Record<Metric, string>> = {
    cpu: 'CPU',
    gpu: 'GPU',
    ram: 'Memory',
    fps: 'FPS',
    frameMs: 'Frame time',
    ping: 'Latency'
};

export function PerformanceChart({ samples, metrics, unit, max }: {
    samples: Sample[];
    metrics: Metric[];
    unit: string;
    max?: number;
}) {
    const el = useRef<HTMLDivElement>(null);
    const instance = useRef<echarts.EChartsType | null>(null);
    useEffect(() => {
        if (!el.current)
            return;
        const chart = echarts.init(el.current, undefined, { renderer: 'canvas' });
        instance.current = chart;
        const observer = new ResizeObserver(() => chart.resize());
        observer.observe(el.current);
        return () => {
            observer.disconnect();
            chart.dispose();
            instance.current = null;
        };
    }, []);
    useEffect(() => {
        instance.current?.setOption({
            animation: false,
            grid: { left: 54, right: 18, top: 18, bottom: 32 },
            tooltip: {
                trigger: 'axis',
                backgroundColor: '#242427',
                borderColor: '#303034',
                textStyle: { color: '#f0f0f1' },
                valueFormatter: (v: unknown) => typeof v === 'number' ? `${v.toFixed(1)}${unit}` : 'Unavailable'
            },
            xAxis: {
                type: 'category',
                boundaryGap: false,
                data: samples.map(s => time(s.at)),
                axisLabel: { color: '#96969f', fontSize: 10, hideOverlap: true },
                axisLine: { lineStyle: { color: '#303034' } },
                axisTick: { show: false }
            },
            yAxis: {
                type: 'value',
                min: 0,
                max,
                axisLabel: { color: '#96969f', fontSize: 10, formatter: `{value}${unit}` },
                splitLine: { lineStyle: { color: '#303034' } }
            },
            series: metrics.map((k, i) => ({
                name: names[k] ?? k,
                type: 'line',
                data: samples.map(s => s[k] ?? null),
                showSymbol: samples.length <= 2,
                symbolSize: 5,
                connectNulls: false,
                lineStyle: {
                    width: 1.6,
                    type: i === 1 ? 'dashed' : i === 2 ? 'dotted' : 'solid',
                    color: ['#a3bb96', '#e1e1e5', '#96969f'][i % 3]
                },
                itemStyle: { color: ['#a3bb96', '#e1e1e5', '#96969f'][i % 3] }
            }))
        }, { notMerge: true });
    }, [samples, metrics, unit, max]);
    return <div
        className="chart"
        ref={el}
        role="img"
        aria-label={`${metrics.join(', ')} history chart`}
    />;
}
