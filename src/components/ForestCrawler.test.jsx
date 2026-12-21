import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import ForestCrawler from './ForestCrawler.jsx';

const model=vi.hoisted(()=>({draw:vi.fn(),dispose:vi.fn()}));
vi.mock('../lib/frostCrawler.js',()=>({createCrawler:vi.fn(()=>model)}));
import {createCrawler} from '../lib/frostCrawler.js';

afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks();});
it('stops drawing between waves and reuses the renderer until exit',async()=>{
 vi.stubGlobal('WebGL2RenderingContext',class{});
 vi.stubGlobal('requestAnimationFrame',vi.fn(()=>21));
 vi.stubGlobal('cancelAnimationFrame',vi.fn());
 const target={x:80,y:250,radius:24,steps:3,side:-1,since:0};
 const {rerender,unmount}=render(<ForestCrawler target={target}/>);
 await waitFor(()=>expect(model.draw).toHaveBeenCalled());
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
 model.draw.mockClear();
 fireEvent(document,new Event('visibilitychange'));
 expect(model.draw).not.toHaveBeenCalled();
 hidden.mockReturnValue(false);
 fireEvent(document,new Event('visibilitychange'));
 expect(model.draw).toHaveBeenCalledOnce();
 hidden.mockRestore();
 rerender(<ForestCrawler/>);
 expect(cancelAnimationFrame).toHaveBeenCalledWith(21);
 expect(model.dispose).not.toHaveBeenCalled();
 model.draw.mockClear();
 rerender(<ForestCrawler target={{...target,side:1}}/>);
 expect(model.draw).toHaveBeenCalledOnce();
 expect(createCrawler).toHaveBeenCalledOnce();
 unmount();
 expect(model.dispose).toHaveBeenCalledOnce();
});
