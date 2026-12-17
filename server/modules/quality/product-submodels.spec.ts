import {
  canonicalSubModel,
  findJdPopSubModelRule,
  findJdSubModelRule,
  findJdSelfOperatedSubModelRule,
  findWarehouseSubModelRule,
  normalizeProductFamily,
  normalizeProductVariant,
} from '@shared/product-submodels';

describe('product sub-model registry', () => {
  it.each([
    ['demoRef1030', 'FS68', 'FS68银白色'],
    ['demoRef1029', 'FS68', 'FS68黑色'],
    ['demoRef1031', 'FS68', 'FS68绫波零联名款'],
    ['demoRef1032', 'B9', 'B9标准款'],
    ['demoRef1033', 'B9X', 'B9X标准款'],
    ['demoRef1034', 'B9X', 'B9X绫波零联名款'],
    ['demoRef1035', 'BS3', 'BS3标准款'],
    ['demoRef1036', 'BS3PRO', 'BS3Pro标准款'],
    ['demoRef1037', 'BS3PRO', 'BS3Pro绫波零联名款'],
  ])('maps new product material %s to %s / %s', (code, productId, subModel) => {
    expect(findWarehouseSubModelRule(code)).toMatchObject({
      productId,
      subModel,
    });
  });

  it.each([
    ['FS68', 'FS68白色', 'FS68银白色'],
    ['FS68', 'FS68EVA', 'FS68绫波零联名款'],
    ['B9X', 'B9X-EVA', 'B9X绫波零联名款'],
    ['BS3PRO', 'BS3 Pro-EVA', 'BS3Pro绫波零联名款'],
  ])('maps Base variant %s / %s', (product, raw, expected) => {
    expect(canonicalSubModel(product, raw)).toBe(expected);
  });
  it('keeps the two GPA6 Endfield variants separate', () => {
    expect(findWarehouseSubModelRule('demoRef1011')).toMatchObject({
      productId: 'GPA6',
      subModel: 'K6终末地·诀',
    });
    expect(findWarehouseSubModelRule('demoRef1012')).toMatchObject({
      productId: 'GPA6',
      subModel: 'K6终末地·卡缪',
    });
    expect(findJdSelfOperatedSubModelRule('100800000041')).toMatchObject({
      subModel: 'K6终末地·诀',
    });
    expect(findJdSelfOperatedSubModelRule('100800000042')).toMatchObject({
      subModel: 'K6终末地·卡缪',
    });
    expect(findJdSelfOperatedSubModelRule('100800000041.0')).toMatchObject({
      subModel: 'K6终末地·诀',
    });
    expect(findJdSelfOperatedSubModelRule('1.00800000042E+11')).toMatchObject({
      subModel: 'K6终末地·卡缪',
    });
  });

  it('keeps K6Pro ZZZ as an independent GPA6PRO collaboration sub-model', () => {
    expect(canonicalSubModel('GPA6PRO', 'K6Pro绝区零')).toBe('GPA6PRO绝区零');
    expect(findJdSelfOperatedSubModelRule('100800000048')).toMatchObject({
      productId: 'GPA6PRO',
      subModel: 'GPA6PRO绝区零',
    });
    expect(findWarehouseSubModelRule('demoRef1013')).toMatchObject({
      productId: 'GPA6PRO',
      subModel: 'GPA6PRO绝区零',
    });
  });

  it('maps K6Pro aliases to GPA6PRO variants without creating a K6Pro product', () => {
    expect(canonicalSubModel('GPA6PRO', 'K6Pro')).toBe('K6Pro');
    expect(canonicalSubModel('GPA6PRO', 'K6Pro影之刃零')).toBe('GPA6PRO影之刃');
  });

  it.each([
    ['demoRef1026', 'M1', 'M1'],
    ['demoRef1027', 'M1', 'M1暮光粉'],
    ['demoRef1028', 'M1', 'M1冰魄蓝'],
    ['demoRef1017', 'FP4', 'FP4'],
    ['demoRef1018', 'FP4', 'FP4极地白'],
    ['demoRef1019', 'FP4', 'FP4明日'],
    ['demoRef1020', 'FP4', 'FP4影之刃零'],
    ['demoRef1015', 'F5PRO', 'F5P'],
    ['demoRef1016', 'F5PRO', 'F5P龙珠版'],
    ['demoRef1021', 'F5S', 'F5S'],
    ['demoRef1010', 'F5SP', 'F5SP'],
    ['demoRef1022', 'K5', 'K5'],
    ['demoRef1023', 'K5', 'K5EVA'],
    ['demoRef1024', 'K5', 'K5明末'],
    ['demoRef1025', 'K5', 'K5龙珠'],
    ['demoRef1008', 'GPA6', 'K6标准版'],
    ['demoRef1009', 'GPA6PRO', 'K6Pro'],
    ['demoRef1014', 'GPA6PRO', 'GPA6PRO影之刃'],
  ])('maps warehouse material %s to %s / %s', (code, productId, subModel) => {
    expect(normalizeProductFamily(code)).toBe(productId);
    expect(canonicalSubModel(productId, code)).toBe(subModel);
  });

  it.each([
    ['K6Pro', 'GPA6PRO', 'K6Pro'],
    ['八爪鱼6Pro', 'GPA6PRO', 'K6Pro'],
    ['K6Pro绝区零', 'GPA6PRO', 'GPA6PRO绝区零'],
    ['K6Pro影之刃', 'GPA6PRO', 'GPA6PRO影之刃'],
    ['F5Pro领主', 'F5PRO', 'F5P龙珠版'],
    ['VADER5S', 'F5S', 'F5S'],
    ['F5SPro', 'F5SP', 'F5SP'],
    ['黑武士5SP', 'F5SP', 'F5SP'],
    ['黑武士5Spro', 'F5SP', 'F5SP'],
    ['K6终末地·诀', 'GPA6', 'K6终末地·诀'],
    ['K6终末地·卡缪', 'GPA6', 'K6终末地·卡缪'],
  ])('normalizes source model %s to %s / %s', (raw, productId, subModel) => {
    expect(normalizeProductVariant(raw)).toMatchObject({
      productId,
      subModel,
      matched: true,
    });
  });

  it('rejects marketplace SKUs from all active SKU resolution', () => {
    expect(findJdPopSubModelRule('10280000000059')).toBeUndefined();
    expect(findJdSubModelRule('10280000000060')).toBeUndefined();
    expect(findJdSubModelRule('10280000000061')).toBeUndefined();
  });

  it('maps the F5SPro catalog identifiers to one standard product', () => {
    expect(findJdSelfOperatedSubModelRule('100800000025')).toMatchObject({
      productId: 'F5SP',
      subModel: 'F5SP',
    });
    expect(normalizeProductFamily('6938000000026')).toBe('F5SP');
    expect(findWarehouseSubModelRule('demoRef1010')).toMatchObject({
      productId: 'F5SP',
      subModel: 'F5SP',
    });
  });
});
