import { displaySubModelName } from '../../client/src/lib/product-display';

describe('displaySubModelName', () => {
  it.each([
    ['K6Pro', 'GPA6PRO'],
    ['K6PRO', 'GPA6PRO'],
    ['K6Pro影之刃', 'GPA6PRO影之刃'],
    ['GPA6PRO', 'GPA6PRO'],
  ])('displays %s as %s', (source, expected) => {
    expect(displaySubModelName(source)).toBe(expected);
  });
});
