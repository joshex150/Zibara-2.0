'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, Trash2, Plus, X, Upload } from 'lucide-react';
import { useData } from '@/context/DataContext';
import { uploadImage, IMAGE_ACCEPT, IMAGE_UPLOAD_HINT } from '@/lib/clientUpload';
import { getSwatchStyle } from '@/lib/colorSwatch';
import { cloudinaryThumb } from '@/lib/cloudinaryUrl';
import { formatMoney, getCurrencyDigits, roundMoney } from '@/lib/money';
import { convertProductPrice, formatListPrice, productPriceCurrency, type ProductPriceCurrency } from '@/lib/productPricing';
import type { Currency } from '@/context/CurrencyContext';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';

interface ColorOption {
  name: string;
  hex: string;
}

interface ProductForm {
  name: string;
  price: number;
  priceCurrency: ProductPriceCurrency;
  description: string;
  images: string[];
  category: string;
  sizes: string[];
  colors: ColorOption[];
  material: string;
  care: string[];
  details: string[];
  expressProductionEligible: boolean;
  discount: { enabled: boolean; type: 'percentage' | 'fixed'; value: number; startsAt?: string; endsAt?: string };
  inStock: boolean;
  featured: boolean;
}

const defaultForm: ProductForm = {
  name: '',
  price: 0,
  // Zibara's catalogue is priced in dollars; naira stays one click away.
  priceCurrency: 'USD',
  description: '',
  images: [''],
  category: '',
  sizes: [],
  colors: [],
  material: '',
  care: [''],
  details: [''],
  expressProductionEligible: true,
  discount: { enabled: false, type: 'percentage', value: 0 },
  inStock: true,
  featured: false,
};

const availableSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

export default function AdminProductEditPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const params = useParams();
  const isNew = params.id === 'new';
  const { categories, categoriesLoading, getCategoryNames } = useData();

  const [form, setForm] = useState<ProductForm>(defaultForm);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  useEffect(() => { fetch('/api/currency/rates', { cache: 'no-store' }).then(r => r.json()).then(data => data.success && setCurrencies(data.rates)).catch(() => undefined); }, []);
  
  const categoryNames = getCategoryNames();

  // Every uploaded URL lands in form.images immediately, so what the admin
  // sees is exactly what gets saved — multi-select uploads every file.
  const handleImageFiles = async (files: FileList | null, replaceIndex?: number) => {
    if (!files?.length) return;
    const selected = Array.from(files);
    setUploading(true);
    try {
      if (replaceIndex !== undefined) {
        const url = await uploadImage(selected[0]);
        setForm(prev => {
          const images = prev.images.filter(img => img.trim());
          if (replaceIndex < images.length) images[replaceIndex] = url;
          else images.push(url);
          return { ...prev, images };
        });
        toast.success('Image uploaded.');
        return;
      }
      const results = await Promise.allSettled(selected.map((file) => uploadImage(file)));
      const urls: string[] = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') urls.push(result.value);
        else toast.error(result.reason instanceof Error ? result.reason.message : `Uploading "${selected[index].name}" failed.`);
      });
      if (urls.length) {
        setForm(prev => ({ ...prev, images: [...prev.images.filter(img => img.trim()), ...urls] }));
        toast.success(`${urls.length} image${urls.length === 1 ? '' : 's'} uploaded.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to upload image.');
    } finally {
      setUploading(false);
    }
  };

  const galleryImages = form.images.filter(img => img.trim());
  const setImages = (images: string[]) => setForm(prev => ({ ...prev, images }));
  const makeMainImage = (index: number) => setImages([galleryImages[index], ...galleryImages.filter((_, i) => i !== index)]);
  const removeImage = (index: number) => setImages(galleryImages.filter((_, i) => i !== index));

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/admin/login');
    } else if (status === 'authenticated' && !isNew) {
      fetchProduct();
    }
  }, [status, router, isNew]);

  const fetchProduct = async () => {
    try {
      const res = await fetch(`/api/admin/products/${params.id}`);
      const data = await res.json();

      if (data.success) {
        setForm({
          name: data.data.name || '',
          price: data.data.price || 0,
          priceCurrency: productPriceCurrency(data.data),
          description: data.data.description || '',
          images: data.data.images?.length ? data.data.images : [''],
          category: data.data.category || '',
          sizes: data.data.sizes || [],
          colors: data.data.colors || [],
          material: data.data.material || '',
          care: Array.isArray(data.data.care) ? data.data.care : data.data.care ? [data.data.care] : [''],
          details: Array.isArray(data.data.details) && data.data.details.length ? data.data.details : [''],
          expressProductionEligible: data.data.expressProductionEligible ?? true,
          discount: {
            enabled: data.data.discount?.enabled ?? false,
            type: data.data.discount?.type || 'percentage', value: data.data.discount?.value || 0,
            startsAt: data.data.discount?.startsAt?.slice(0, 16), endsAt: data.data.discount?.endsAt?.slice(0, 16),
          },
          inStock: data.data.inStock ?? true,
          featured: data.data.featured ?? false,
        });
      } else {
        setError('Product not found');
      }
    } catch (error) {
      console.error('Error fetching product:', error);
      setError('Failed to fetch product');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);

    // Validation
    if (!form.name.trim()) {
      setError('Product name is required');
      setSaving(false);
      return;
    }
    if (form.price <= 0) {
      setError('Price must be greater than 0');
      setSaving(false);
      return;
    }
    if (!form.category.trim()) {
      setError('Category is required');
      setSaving(false);
      return;
    }

    // Filter out empty values
    const cleanedForm = {
      ...form,
      images: form.images.filter(img => img.trim()),
      care: form.care.filter(c => c.trim()),
      details: form.details.filter(detail => detail.trim()),
    };
    if (form.discount.enabled && (form.discount.value <= 0 || (form.discount.type === 'percentage' && form.discount.value > 100) || (form.discount.type === 'fixed' && form.discount.value >= form.price))) {
      setError('Enter a valid discount that does not reduce the product price to zero.');
      setSaving(false);
      return;
    }

    try {
      const url = isNew ? '/api/admin/products' : `/api/admin/products/${params.id}`;
      const method = isNew ? 'POST' : 'PUT';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanedForm),
      });

      const data = await res.json();

      if (data.success) {
        router.push('/admin/products');
      } else {
        setError(data.error || 'Failed to save product');
      }
    } catch (error) {
      console.error('Error saving product:', error);
      setError('Failed to save product');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm('Are you sure you want to delete this product?')) {
      return;
    }

    try {
      const res = await fetch(`/api/admin/products/${params.id}`, {
        method: 'DELETE',
      });

      if (res.ok) {
        router.push('/admin/products');
      } else {
        setError('Failed to delete product');
      }
    } catch (error) {
      console.error('Error deleting product:', error);
      setError('Failed to delete product');
    }
  };

  const addCareField = () => {
    setForm(prev => ({ ...prev, care: [...prev.care, ''] }));
  };

  const removeCareField = (index: number) => {
    setForm(prev => ({
      ...prev,
      care: prev.care.filter((_, i) => i !== index),
    }));
  };

  const updateCare = (index: number, value: string) => {
    setForm(prev => ({
      ...prev,
      care: prev.care.map((c, i) => (i === index ? value : c)),
    }));
  };

  const addColorField = () => {
    setForm(prev => ({ ...prev, colors: [...prev.colors, { name: '', hex: '#000000' }] }));
  };

  const removeColorField = (index: number) => {
    setForm(prev => ({
      ...prev,
      colors: prev.colors.filter((_, i) => i !== index),
    }));
  };

  const updateColor = (index: number, field: 'name' | 'hex', value: string) => {
    setForm(prev => ({
      ...prev,
      colors: prev.colors.map((color, i) => 
        i === index ? { ...color, [field]: value } : color
      ),
    }));
  };

  // Switching currency converts what was entered at the market rate, so the
  // price naira customers pay is unchanged and the number is never misread
  // in the new currency ($120 becoming ₦120).
  const changePriceCurrency = (priceCurrency: ProductPriceCurrency) => {
    if (priceCurrency === form.priceCurrency) return;
    const nairaPerDollar = currencies.find((currency) => currency.code === 'NGN')?.rate;
    if (!form.price || !nairaPerDollar) {
      setForm(prev => ({ ...prev, priceCurrency }));
      if (form.price) toast.error('There is no NGN rate to convert with. Re-enter the price in the new currency.');
      return;
    }
    const convert = (amount: number) => priceCurrency === 'NGN' ? Math.round(amount * nairaPerDollar) : roundMoney(amount / nairaPerDollar, 2);
    const price = convert(form.price);
    setForm(prev => ({
      ...prev,
      priceCurrency,
      price,
      discount: prev.discount.type === 'fixed' && prev.discount.value ? { ...prev.discount, value: convert(prev.discount.value) } : prev.discount,
    }));
    toast.success(`Price converted to ${formatListPrice({ price, priceCurrency })} at the market rate. Check it before saving.`);
  };

  const pricePreview = form.price > 0
    ? currencies.map((currency) => {
      const amount = convertProductPrice(form.price, form.priceCurrency, currency);
      return Number.isFinite(amount)
        ? formatMoney(amount, currency.code, currency.decimalPlaces ?? getCurrencyDigits(currency.code))
        : `${currency.code} unavailable`;
    }).join(' · ')
    : '';

  const toggleSize = (size: string) => {
    setForm(prev => ({
      ...prev,
      sizes: prev.sizes.includes(size)
        ? prev.sizes.filter(s => s !== size)
        : [...prev.sizes, size],
    }));
  };

  if (status === 'loading' || loading) {
    return <PageLoadingState label="Loading product editor" />;
  }

  if (!session) {
    return null;
  }

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream scroll-mt-32 pt-24 md:pt-28">
      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
          <div className="flex items-center gap-3 md:gap-4">
            <Link
              href="/admin/products"
              className="p-2 bg-zibara-deep hover:bg-zibara-cream/10 transition-colors shrink-0"
            >
              <ArrowLeft size={18} className="md:w-5 md:h-5 text-zibara-cream" />
            </Link>
            <div>
              <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-zibara-cream uppercase tracking-wider">
                {isNew ? 'Add Product' : 'Edit Product'}
              </h1>
              <p className="text-zibara-cream/75 text-xs md:text-sm mt-1">
                {isNew ? 'Create a new product' : 'Update product details'}
              </p>
            </div>
          </div>
          {!isNew && (
            <button
              onClick={handleDelete}
              className="flex w-fit items-center gap-2 bg-zibara-crimson text-zibara-cream px-4 py-2 font-semibold hover:bg-zibara-crimson transition-colors"
            >
              <Trash2 size={18} />
              Delete
            </button>
          )}
        </div>

        {/* Error Message */}
        {error && (
          <div className="bg-zibara-crimson/25 border border-zibara-crimson/25 text-red-300 px-4 py-3 mb-6">
            {error}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Basic Info */}
          <div className="bg-zibara-deep p-6 space-y-4">
            <h2 className="text-lg font-bold text-zibara-cream mb-4">Basic Information</h2>

            <div>
              <label className="block text-sm font-semibold text-zibara-cream/75 mb-2">
                Product Name *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm(prev => ({ ...prev, name: e.target.value }))}
                className="w-full px-4 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                placeholder="e.g., LUMA SHEATH DRESS"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="product-price" className="block text-sm font-semibold text-zibara-cream/75 mb-2">
                  Price *
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="Price currency"
                    value={form.priceCurrency}
                    onChange={(e) => changePriceCurrency(e.target.value as ProductPriceCurrency)}
                    className="shrink-0 pl-3 pr-10 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                  >
                    <option value="NGN">₦ NGN</option>
                    <option value="USD">$ USD</option>
                  </select>
                  <input
                    id="product-price"
                    type="number"
                    value={form.price}
                    onChange={(e) => setForm(prev => ({ ...prev, price: parseFloat(e.target.value) || 0 }))}
                    className="min-w-0 flex-1 px-4 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                    min="0"
                    step={form.priceCurrency === 'NGN' ? '1' : '0.01'}
                  />
                </div>
                {pricePreview && (
                  <p className="mt-2 text-xs text-zibara-cream/65">
                    Customers pay {pricePreview}
                    {form.priceCurrency === 'NGN' && <> — set the rate other currencies pay on the <Link href="/admin/currency" className="underline">Currency page</Link>.</>}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-zibara-cream/75 mb-2">
                  Category *
                </label>
                <select
                  aria-label="Category"
                  value={form.category}
                  onChange={(e) => setForm(prev => ({ ...prev, category: e.target.value }))}
                  className="w-full px-4 py-3 border border-zibara-cream/10 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep text-zibara-cream"
                  disabled={categoriesLoading}
                >
                  <option value="">
                    {categoriesLoading ? 'Loading categories...' : 'Select a category'}
                  </option>
                  {categoryNames.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
                {categoryNames.length === 0 && !categoriesLoading && (
                  <p className="text-xs text-red-300 mt-1">
                    No categories found. <Link href="/admin/categories" className="underline">Create categories first</Link>
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-zibara-cream/75 mb-2">
                Description
              </label>
              <textarea
                value={form.description}
                onChange={(e) => setForm(prev => ({ ...prev, description: e.target.value }))}
                className="w-full px-4 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                rows={4}
                placeholder="Describe your product..."
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-zibara-cream/75 mb-2">
                Material
              </label>
              <input
                type="text"
                value={form.material}
                onChange={(e) => setForm(prev => ({ ...prev, material: e.target.value }))}
                className="w-full px-4 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                placeholder="e.g., 100% Silk Crepe"
              />
            </div>
          </div>

          {/* Images */}
          <div className="bg-zibara-deep p-6 space-y-6">
            <div>
              <h2 className="text-lg font-bold text-zibara-cream">Images</h2>
              <p className="text-sm text-zibara-cream/65 mt-1">{IMAGE_UPLOAD_HINT}</p>
            </div>

            {/* Main image */}
            <div className="space-y-3">
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-zibara-cream">Main image</p>
                <p className="text-xs text-zibara-cream/65 mt-1">Shown on product cards and as the first photo on the product page.</p>
              </div>
              {galleryImages[0] ? (
                <div className="relative w-44 h-56 overflow-hidden border-2 border-zibara-cream/30 bg-zibara-deep group">
                  <img src={cloudinaryThumb(galleryImages[0], 480)} alt="Main product image" className="w-full h-full object-cover" />
                  <span className="absolute left-2 top-2 bg-zibara-crimson px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zibara-cream">Main</span>
                  <div className="absolute inset-0 bg-zibara-black/80 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => removeImage(0)}
                      className="px-3 py-1 bg-zibara-crimson text-zibara-cream text-xs font-semibold hover:bg-zibara-crimson"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex h-56 w-44 items-center justify-center border-2 border-dashed border-zibara-cream/25 bg-zibara-cream/10 px-4 text-center text-sm text-zibara-cream/55">
                  No main image yet
                </div>
              )}
              <label className={`inline-flex cursor-pointer items-center gap-2  border-2 border-zibara-cream/50 bg-zibara-deep px-4 py-2 font-semibold text-zibara-cream transition-colors hover:bg-zibara-crimson hover:text-zibara-cream ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
                <Upload size={16} />
                {uploading ? 'Uploading…' : galleryImages[0] ? 'Replace main image' : 'Upload main image'}
                <input
                  type="file"
                  accept={IMAGE_ACCEPT}
                  className="sr-only"
                  disabled={uploading}
                  onChange={(e) => { handleImageFiles(e.target.files, 0); e.target.value = ''; }}
                />
              </label>
            </div>

            {/* Gallery images */}
            <div className="space-y-3">
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-zibara-cream">Other images</p>
                <p className="text-xs text-zibara-cream/65 mt-1">Extra photos shown in the product gallery. You can select several files at once — every one is uploaded and saved. Use “Make main” to promote one.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                {galleryImages.slice(1).map((url, sliceIndex) => {
                  const index = sliceIndex + 1;
                  return (
                    <div key={`${url}-${index}`} className="relative h-40 w-32 overflow-hidden border-2 border-zibara-cream/20 bg-zibara-deep group">
                      <img src={cloudinaryThumb(url, 320)} alt={`Product image ${index + 1}`} className="h-full w-full object-cover" />
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zibara-black/80 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => makeMainImage(index)}
                          className=" bg-zibara-deep px-3 py-1 text-xs font-semibold text-zibara-cream/75 hover:bg-zibara-cream/5"
                        >
                          Make main
                        </button>
                        <button
                          type="button"
                          onClick={() => removeImage(index)}
                          className=" bg-zibara-crimson px-3 py-1 text-xs font-semibold text-zibara-cream hover:bg-zibara-crimson"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
                <label className={`flex h-40 w-32 cursor-pointer flex-col items-center justify-center gap-2  border-2 border-dashed border-zibara-cream/25 bg-zibara-cream/10 text-xs font-semibold text-zibara-cream transition-colors hover:border-zibara-cream/50 hover:bg-zibara-deep ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
                  <Plus size={20} />
                  {uploading ? 'Uploading…' : 'Add images'}
                  <input
                    type="file"
                    multiple
                    accept={IMAGE_ACCEPT}
                    className="sr-only"
                    disabled={uploading}
                    onChange={(e) => { handleImageFiles(e.target.files); e.target.value = ''; }}
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Sizes */}
          <div className="bg-zibara-deep p-6">
            <h2 className="text-lg font-bold text-zibara-cream mb-4">Available Sizes</h2>
            <div className="flex flex-wrap gap-2">
              {availableSizes.map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => toggleSize(size)}
                  className={`px-6 py-3 rounded-full font-semibold transition-colors ${
                    form.sizes.includes(size)
                      ? 'bg-zibara-crimson text-zibara-cream'
                      : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/5'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          {/* Colors */}
          <div className="bg-zibara-deep p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-zibara-cream">Product Colors</h2>
              <button
                type="button"
                onClick={addColorField}
                className="flex items-center gap-1 text-sm text-zibara-cream hover:underline"
              >
                <Plus size={16} />
                Add Color
              </button>
            </div>

            {form.colors.length === 0 ? (
              <p className="text-sm text-zibara-cream/65 italic">No colors added yet. Click "Add Color" to add one.</p>
            ) : (
              <div className="space-y-3">
                {form.colors.map((color, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-3 bg-zibara-deep p-3 ">
                    {/* min-w-0 on the name input lets this row shrink on narrow
                        screens instead of forcing the page wider; the swatch
                        pair wraps above the input when space runs out. */}
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 basis-52">
                      <input
                        type="color"
                        value={color.hex}
                        onChange={(e) => updateColor(index, 'hex', e.target.value)}
                        className="w-12 h-12 shrink-0 border border-zibara-cream/20 cursor-pointer"
                        title="Select color"
                      />
                      <span
                        className="h-12 w-12 shrink-0 rounded-full border-2 border-zibara-cream/20"
                        style={getSwatchStyle(color.name, color.hex)}
                        title="How shoppers see this color (multicolour names show a colour wheel)"
                      />
                      <input
                        type="text"
                        value={color.name}
                        onChange={(e) => updateColor(index, 'name', e.target.value)}
                        className="min-w-0 flex-1 basis-36 px-4 py-2 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                        placeholder="Colour name (e.g., Oxblood or Obsidian)"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeColorField(index)}
                      className="p-2 text-red-500 hover:bg-zibara-crimson/25 transition-colors"
                      title="Remove color"
                    >
                      <X size={18} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-zibara-deep p-6 space-y-4">
            <h2 className="text-lg font-bold text-zibara-cream">Product Details</h2>
            <p className="text-xs text-zibara-cream/65">One detail per line. Leave empty to use the global Site Content default.</p>
            <textarea rows={6} value={form.details.join('\n')}
              onChange={(e) => setForm(prev => ({ ...prev, details: e.target.value.split('\n') }))}
              className="w-full px-4 py-3 border border-zibara-cream/20 bg-zibara-deep" />
          </div>

          <div className="overflow-hidden border border-zibara-cream/5 bg-zibara-deep shadow-sm">
            <div className="flex flex-col gap-4 border-b border-zibara-cream/5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div>
                <h2 className="text-lg font-bold text-zibara-cream">Product Discount</h2>
                <p className="mt-1 text-xs text-zibara-cream/65">Set an optional sale price and schedule when it is available.</p>
              </div>
              <button type="button" aria-pressed={form.discount.enabled} onClick={() => setForm(prev => ({ ...prev, discount: { ...prev.discount, enabled: !prev.discount.enabled } }))} className="flex h-11 w-full min-w-0 items-center justify-between gap-3 border border-zibara-cream/10 bg-zibara-deep px-3 text-sm font-semibold text-zibara-cream outline-none transition focus:ring-2 focus:ring-zibara-gold/50 sm:w-56">
                <span className="min-w-0 flex-1 text-left">{form.discount.enabled ? 'Discount enabled' : 'Discount disabled'}</span>
                <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${form.discount.enabled ? 'bg-zibara-crimson' : 'bg-zibara-cream/20'}`}>
                  <span className={`absolute left-0 top-1 block h-4 w-4 rounded-full bg-zibara-deep shadow transition-transform ${form.discount.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </span>
              </button>
            </div>
            <div className={`grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-4 sm:p-6 ${form.discount.enabled ? '' : 'opacity-60'}`}>
              <label className="min-w-0 text-sm font-semibold text-zibara-cream">
                <span className="mb-1.5 block">Discount type</span>
                <select value={form.discount.type} onChange={(e) => setForm(prev => ({ ...prev, discount: { ...prev.discount, type: e.target.value as 'fixed' | 'percentage' } }))} className="h-11 w-full border border-zibara-cream/20 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50">
                  <option value="percentage">Percentage</option>
                  <option value="fixed">Fixed {form.priceCurrency} per unit</option>
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold text-zibara-cream">
                <span className="mb-1.5 block">Discount value</span>
                <input type="number" min="0" value={form.discount.value} onChange={(e) => setForm(prev => ({ ...prev, discount: { ...prev.discount, value: Number(e.target.value) } }))} className="h-11 w-full border border-zibara-cream/20 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" placeholder={form.discount.type === 'percentage' ? '10%' : form.priceCurrency === 'NGN' ? '5000 NGN' : '10.00 USD'} />
              </label>
              <label className="min-w-0 text-sm font-semibold text-zibara-cream">
                <span className="mb-1.5 block">Starts at <span className="font-normal text-zibara-cream/55">(optional)</span></span>
                <input type="datetime-local" value={form.discount.startsAt || ''} onChange={(e) => setForm(prev => ({ ...prev, discount: { ...prev.discount, startsAt: e.target.value || undefined } }))} className="h-11 w-full min-w-0 border border-zibara-cream/20 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
              </label>
              <label className="min-w-0 text-sm font-semibold text-zibara-cream">
                <span className="mb-1.5 block">Ends at <span className="font-normal text-zibara-cream/55">(optional)</span></span>
                <input type="datetime-local" value={form.discount.endsAt || ''} onChange={(e) => setForm(prev => ({ ...prev, discount: { ...prev.discount, endsAt: e.target.value || undefined } }))} className="h-11 w-full min-w-0 border border-zibara-cream/20 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
              </label>
            </div>
          </div>

          {/* Care Instructions */}
          <div className="bg-zibara-deep p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-zibara-cream">Care Instructions</h2>
              <button
                type="button"
                onClick={addCareField}
                className="flex items-center gap-1 text-sm text-zibara-cream hover:underline"
              >
                <Plus size={16} />
                Add Instruction
              </button>
            </div>

            {form.care.map((care, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  type="text"
                  value={care}
                  onChange={(e) => updateCare(index, e.target.value)}
                  className="flex-1 px-4 py-3 border border-zibara-cream/20 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent bg-zibara-deep"
                  placeholder="e.g., Hand wash cold"
                />
                {form.care.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeCareField(index)}
                    className="p-2 text-red-500 hover:bg-zibara-crimson/25 "
                  >
                    <X size={20} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Status */}
          <div className="bg-zibara-deep p-6">
            <h2 className="text-lg font-bold text-zibara-cream mb-4">Status</h2>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.inStock}
                  onChange={(e) => setForm(prev => ({ ...prev, inStock: e.target.checked }))}
                  className="w-5 h-5 border-zibara-cream/20 text-zibara-cream focus:ring-zibara-gold/50"
                />
                <span className="text-sm font-medium text-zibara-cream/75">In Stock</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(e) => setForm(prev => ({ ...prev, featured: e.target.checked }))}
                  className="w-5 h-5 border-zibara-cream/20 text-zibara-cream focus:ring-zibara-gold/50"
                />
                <span className="text-sm font-medium text-zibara-cream/75">Featured Product</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.expressProductionEligible}
                  onChange={(e) => setForm(prev => ({ ...prev, expressProductionEligible: e.target.checked }))}
                  className="w-5 h-5 border-zibara-cream/20 text-zibara-cream" />
                <span className="text-sm font-medium text-zibara-cream/75">Express production eligible</span>
              </label>
            </div>
          </div>

          {/* Submit */}
          <div className="flex items-center justify-end gap-4">
            <Link
              href="/admin/products"
              className="px-6 py-3 bg-zibara-cream/10 text-zibara-cream/75 font-semibold hover:bg-zibara-cream/20 transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-6 py-3 bg-zibara-crimson text-zibara-cream font-semibold hover:bg-zibara-blood transition-colors disabled:opacity-50"
            >
              <Save size={18} />
              {saving ? 'Saving...' : isNew ? 'Create Product' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
