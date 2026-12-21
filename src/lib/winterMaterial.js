// Stable object-space grain stays fixed to the ice or fabric as it moves.
export function winterGrain(material){
 material.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 localPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
   '#include <begin_vertex>\nlocalPoint=position;');
  shader.fragmentShader='varying vec3 localPoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
   #include <color_fragment>
   vec3 grain = fract(localPoint * vec3(53.17,71.42,42.73));
   grain += dot(grain,grain.yxz+31.32);
   float fleck = fract((grain.x + grain.y)*grain.z);
   diffuseColor.rgb *= 0.78 + fleck*0.44;
   diffuseColor.rgb += vec3(0.12,0.16,0.19)*smoothstep(0.94,1.0,fleck)*max(0.,vNormal.y);
  `);
 };
 return material;
}
