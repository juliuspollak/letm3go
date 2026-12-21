// Three restores its own GPU resources first. Reveal the canvas only after
// the next successful draw, including on reduced-motion (single-frame) views.
export function snowCanvas(canvas,model,flag,repaint){
 const host=canvas.parentElement;
 let lost=false,retry,delay=100;
 function fallback(){
  delete host.dataset[flag];
  canvas.style.visibility='hidden';
 }
 function suspend(event){
  event.preventDefault();
  clearTimeout(retry);
  lost=true;
  fallback();
 }
 function restore(){
  lost=false;
  clearTimeout(retry);
  retry=null;delay=100;
  repaint();
 }
 canvas.addEventListener('webglcontextlost',suspend);
 canvas.addEventListener('webglcontextrestored',restore);
 fallback();
 return {
  draw(...args){
   if(lost||retry!=null)return;
   try{
    if(model.draw(...args)===false||lost)return;
    delay=100;
    if(!host.dataset[flag]){
     host.dataset[flag]='true';
     canvas.style.visibility='';
    }
   }catch{
    fallback();
    // Reduced-motion scenes have no idle loop. Back off persistent GPU errors.
    retry=setTimeout(()=>{
     retry=null;
     if(!lost&&!document.hidden)repaint();
    },delay);
    delay=Math.min(4000,delay*2);
   }
  },
  dispose(){
   clearTimeout(retry);
   canvas.removeEventListener('webglcontextlost',suspend);
   canvas.removeEventListener('webglcontextrestored',restore);
   fallback();
   model.dispose();
  }
 };
}
