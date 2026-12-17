import { useState, type FormEvent } from 'react';
import { Plus, Save, X } from 'lucide-react';
import type { CreateCatalogProductRequest, ProductMappingListDto } from '@shared/api.interface';
import { createCatalogProduct } from '../api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type VariantType = CreateCatalogProductRequest['variants'][number]['variantType'];
type VariantDraft = { id: number; subModel: string; variantType: VariantType; jdSkus: string; materialCodes: string; barcodes: string };
type Props = {
  onCreated: (result: ProductMappingListDto) => void;
  onOpenSales: () => void;
  errorMessage: (error: unknown, fallback: string) => string;
};

const emptyVariant = (id: number): VariantDraft => ({
  id, subModel: '', variantType: '标准款', jdSkus: '', materialCodes: '', barcodes: '',
});
const entries = (value: string) => value.split(/[\n,，、;；]+/u).map((item) => item.trim()).filter(Boolean);
const identifierFields = [
  { key: 'jdSkus', label: '京东 SKU' },
  { key: 'materialCodes', label: '物料号' },
  { key: 'barcodes', label: '69 码' },
] as const;

export default function CatalogProductPage({ onCreated, onOpenSales, errorMessage }: Props) {
  const [productId, setProductId] = useState('');
  const [productName, setProductName] = useState('');
  const [aliases, setAliases] = useState('');
  const [variants, setVariants] = useState([emptyVariant(1)]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState('');

  function updateVariant(id: number, change: Partial<VariantDraft>) {
    setVariants((current) => current.map((item) => item.id === id ? { ...item, ...change } : item));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setMessage('');
    setCreated('');
    setSaving(true);
    try {
      const id = productId.trim().toUpperCase();
      const result = await createCatalogProduct({
        productId: id,
        productName,
        aliases: entries(aliases),
        variants: variants.map((variant, index) => ({
          subModel: variant.subModel.trim() || (index === 0 ? id : ''),
          variantType: variant.variantType,
          jdSkus: entries(variant.jdSkus),
          materialCodes: entries(variant.materialCodes),
          barcodes: entries(variant.barcodes),
        })),
      });
      onCreated(result);
      setCreated(id);
      setProductId('');
      setProductName('');
      setAliases('');
      setVariants([emptyVariant(1)]);
    } catch (error) {
      setMessage(errorMessage(error, '新增产品失败，请检查映射后重试。'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="light-page">
      <form className="workspace-panel grid max-w-5xl gap-5 p-6" onSubmit={(event) => void submit(event)}>
        <p>保存后，产品会出现在周/月仪表盘、品退率看板和产品 / 子型号销量明细中。</p>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-2">
            <span>产品 ID</span>
            <Input required pattern="[A-Za-z0-9][A-Za-z0-9\-]{0,39}" value={productId}
              placeholder="例如 F5SP" onChange={(event) => setProductId(event.target.value)} />
          </label>
          <label className="grid gap-2">
            <span>展示名称</span>
            <Input required value={productName} maxLength={80}
              placeholder="例如 F5SPro" onChange={(event) => setProductName(event.target.value)} />
          </label>
        </div>
        <label className="grid gap-2">
          <span>售后型号别名</span>
          <Textarea value={aliases} onChange={(event) => setAliases(event.target.value)}
            placeholder="例如 黑武士5SP、黑武士5Spro。多个别名可用换行或逗号分隔。" />
        </label>
        {variants.map((variant, index) => (
          <fieldset key={variant.id} className="grid gap-4 rounded-lg border p-4">
            <legend className="px-2 font-semibold">子型号 {index + 1}</legend>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-2">
                <span>子型号名称</span>
                <Input required={index > 0} value={variant.subModel} maxLength={100}
                  placeholder={index === 0 ? '留空时使用产品 ID' : '请输入子型号'}
                  onChange={(event) => updateVariant(variant.id, { subModel: event.target.value })} />
              </label>
              <div className="grid gap-2">
                <span id={`variant-type-${variant.id}`}>版本类型</span>
                <Select value={variant.variantType}
                  onValueChange={(value: VariantType) => updateVariant(variant.id, { variantType: value })}>
                  <SelectTrigger aria-labelledby={`variant-type-${variant.id}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="标准款">标准款</SelectItem>
                    <SelectItem value="联名款">联名款</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {identifierFields.map(({ key, label }) => (
                <label key={key} className="grid gap-2">
                  <span>{label}</span>
                  <Textarea placeholder="可选，每行一个" value={variant[key]}
                    onChange={(event) => updateVariant(variant.id, { [key]: event.target.value })} />
                </label>
              ))}
            </div>
            {variants.length > 1 && (
              <Button type="button" variant="ghost" className="justify-self-start"
                onClick={() => setVariants((current) => current.filter((item) => item.id !== variant.id))}>
                <X size={16} />移除此子型号
              </Button>
            )}
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" disabled={variants.length >= 30}
            onClick={() => setVariants((current) => [...current, emptyVariant(Math.max(...current.map((item) => item.id)) + 1)])}>
            <Plus size={16} />添加子型号
          </Button>
          <Button type="submit" disabled={saving}><Save size={16} />{saving ? '保存中…' : '保存产品'}</Button>
        </div>
        {message && <p role="alert" className="text-red-700">{message}</p>}
        {created && <div role="status" className="flex flex-wrap items-center gap-3">
          <span>产品 {created} 已保存。</span>
          <Button type="button" variant="outline" onClick={onOpenSales}>查看销量明细</Button>
        </div>}
      </form>
    </div>
  );
}
