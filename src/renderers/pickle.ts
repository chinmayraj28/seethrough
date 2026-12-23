import type { Renderer } from '../frame/contract';
import { pickleView } from './lib/data-pickle-view';

const render: Renderer = async (ctx) => { ctx.root.append(pickleView(ctx, await ctx.bytes())); };

export default render;
