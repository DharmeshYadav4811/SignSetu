export function normalize(pointsObj) {
  const { posePoints, leftHandPoints, rightHandPoints } = pointsObj;
  
  const ls = posePoints[1]; // left_shoulder
  const rs = posePoints[2]; // right_shoulder
  
  if (!ls || !rs) return new Array(98).fill(0); 
  
  const ox = (ls.x + rs.x) / 2;
  const oy = (ls.y + rs.y) / 2;
  const s = Math.hypot(ls.x - rs.x, ls.y - rs.y) || 1;
  
  const allPoints = [...posePoints, ...leftHandPoints, ...rightHandPoints];
  return allPoints.flatMap(p => p ? [(p.x - ox) / s, (p.y - oy) / s] : [0, 0]);
}
