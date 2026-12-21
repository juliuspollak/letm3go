// Three restores its own GPU resources first. Reveal the canvas only after
// the next successful draw, including on reduced-motion (single-frame) views.
export function snowCanvas(canvas,model,flag,repaint){
 const host=canvas.parentElement;
 let lost=false,failed=false;
 function fallback(){
  delete host.dataset[flag];
  canvas.style.visibility='hidden';
 }
 function suspend(event){
  event.preventDefault();
  lost=true;
  fallback();
 }
 function restore(){
  lost=false;
  failed=false;
  repaint();
 }
 canvas.addEventListener('webglcontextlost',suspend);
 canvas.addEventListener('webglcontextrestored',restore);
 fallback();
 return {
  draw(...args){
   if(lost||failed)return;
   try{
    if(model.draw(...args)===false||lost)return;
    if(!host.dataset[flag]){
     host.dataset[flag]='true';
     canvas.style.visibility='';
    }
   }catch{
    failed=true;
    fallback();
   }
  },
  dispose(){
   canvas.removeEventListener('webglcontextlost',suspend);
   canvas.removeEventListener('webglcontextrestored',restore);
   fallback();
   model.dispose();
  }
 };
}
