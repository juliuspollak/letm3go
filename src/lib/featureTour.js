// Change the release key when shipping a different tour. Rebuilds of the
// same features shouldn't make anyone repeat the introduction.
export const tourKey=owner=>'letm3go:tour:snowball-1:'+owner;
export function needsTour(owner){
 try{return !localStorage.getItem(tourKey(owner));}catch{return false;}
}
