/** Small evaluator for the supported contribution expressions, used by the VS Code host adapter. */
export function whenMatches(expression,context){
 if(!expression)return true;
 return expression.split(/\s*\|\|\s*/).some(term=>term.split(/\s*&&\s*/).every(part=>{
  part=part.trim();if(part==='false')return false;if(part==='true')return true;
  const regex=/^([\w.]+)\s*=~\s*\/(.*)\/([imu]*)$/.exec(part);if(regex)return new RegExp(regex[2],regex[3]).test(String(context[regex[1]]??''));
  const compare=/^([\w.]+)\s*(==|!=)\s*(.+)$/.exec(part);if(compare)return compare[2]==='=='?context[compare[1]]===compare[3]:context[compare[1]]!==compare[3];
  if(part.startsWith('!'))return !context[part.slice(1)];return !!context[part];
 }));
}
