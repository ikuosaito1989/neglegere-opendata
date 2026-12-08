export const businessPageRows = 2048;
export const childcarePageRows = 512;
export const corporateBucket = (number: string) => number.slice(1, 5);

export function catalogBucket(identifier: string) {
  let sum = 0;
  for (const character of identifier) sum += character.codePointAt(0)!;
  return sum % 256;
}
