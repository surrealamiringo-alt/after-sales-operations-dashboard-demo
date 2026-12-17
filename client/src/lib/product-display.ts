export { displayProductName } from '@shared/product-submodels';

export function displaySubModelName(value: string) {
  return value
    .replace(/^(?:K6Pro|八爪鱼6Pro)/iu, 'GPA6PRO')
    .replace(/^(?:K6(?!Pro)|八爪鱼6(?!Pro))/iu, 'GPA6');
}
