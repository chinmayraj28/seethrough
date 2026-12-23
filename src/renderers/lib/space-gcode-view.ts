import { Box3, BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Vector3 } from 'three';
import type { Ctx } from '../../frame/contract';
import { parseGcode, duration } from './space-gcode';
import { createStage } from './space-stage';
import { count, cssVar, dims, len, num, pause, slider, toggle } from './space-ui';

/** A printer or router path, one layer at a time. */
export async function showGcode(ctx: Ctx): Promise<void> {
  const text = await ctx.text(400 * 1024 * 1024);
  const p = await parseGcode(text, pause, () => ctx.signal.aborted);
  if (ctx.signal.aborted) return;
  if (!p.extrude.length && !p.travel.length) throw new Error('No movements were found in this file, so there is no path to draw.');
  const only = !p.extrude.length;
  const min = only ? null : p.min, max = only ? null : p.max;
  ctx.facts([
    ...p.facts,
    ...(p.milling ? [['Cutting length', len(p.extrudeLength, 'mm')], ['Rapid moves', len(p.travelLength, 'mm')]] : [
      ['Layers', count(p.layers.length)],
      ...(p.facts.some(([k]) => k === 'Filament') ? [] : [['Filament', `${num(p.filament / 1000)} m`]]),
      ['Travel', len(p.travelLength, 'mm')],
    ]) as [string, string][],
    ...(p.facts.some(([k]) => k === 'Print time') ? [] : [['Time at full speed', duration(p.seconds)] as [string, string]]),
    ...(min && max ? [[p.milling ? 'Size of the cut' : 'Printed size', dims(max[0] - min[0], max[1] - min[1], max[2] - min[2], 'mm')] as [string, string]] : []),
    ['Moves', count(p.moves)],
  ]);
  if (p.cut) ctx.finding('info', 'The path is very long. Only the first 6 million segments are drawn.');

  const stage = await createStage(ctx, { label: 'Toolpath', unit: 'mm', scan: true, wire: false });
  if (!stage) return;
  stage.setUp('z');
  const geo = (a: Float32Array) => new BufferGeometry().setAttribute('position', new BufferAttribute(a, 3));
  const ex = new LineSegments(geo(p.extrude), new LineBasicMaterial());
  const tr = new LineSegments(geo(p.travel), new LineBasicMaterial({ transparent: true, opacity: 0.45 }));
  const top = new LineSegments(geo(p.extrude), new LineBasicMaterial());
  for (const l of [ex, tr, top]) l.frustumCulled = false;
  tr.visible = p.milling || only;
  top.visible = false;
  stage.content.add(ex, tr, top);
  stage.scanLines(ex, stage.scanLine('orange', p.extrudeLength, 0.95));
  stage.scanLines(tr, stage.scanLine('blue', Math.max(p.travelLength, p.extrudeLength * 0.4), 0.35));
  const topLine = stage.scanLine('ink', p.extrudeLength / p.layers.length, 0.7);
  stage.scanLines(top, topLine);
  stage.onTheme(() => {
    (ex.userData.solid as LineBasicMaterial).color.set(cssVar('--orange'));
    (tr.userData.solid as LineBasicMaterial).color.set(cssVar('--blue'));
    (top.userData.solid as LineBasicMaterial).color.set(cssVar('--ink'));
  });

  const show = (n: number) => {
    const l = p.layers[n - 1]!;
    const from = p.layers[n - 2]?.extrude ?? 0;
    ex.geometry.setDrawRange(0, l.extrude * 2);
    tr.geometry.setDrawRange(0, l.travel * 2);
    top.geometry.setDrawRange(from * 2, (l.extrude - from) * 2);
    top.visible = n < p.layers.length;
    stage.invalidate();
  };
  if (p.layers.length > 1) {
    const s = slider('Layer', 1, p.layers.length, p.layers.length, (v) => `${v} of ${p.layers.length}, ${num(p.layers[v - 1]!.z)} mm`, show);
    stage.ui.tools.append(s.el);
  }
  if (p.travel.length && p.extrude.length) stage.ui.tools.append(toggle(p.milling ? 'Rapid moves' : 'Travel', tr.visible, (on) => { tr.visible = on; stage.invalidate(); }));
  show(p.layers.length);
  stage.place(min && max ? { box: new Box3(new Vector3(...min), new Vector3(...max)) } : {});
  stage.setScan(true);
}
