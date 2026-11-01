'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  ShoppingBag,
  ArrowLeft,
  Trash2,
  Plus,
  Minus,
  ShieldCheck,
  Truck,
  MapPin,
  Tag,
  Check,
  Bookmark,
  AlertTriangle,
  Sparkles,
  CheckCircle2,
  BookOpen,
} from 'lucide-react';
import { useStore } from '@/context/StoreContext';
import { pincodeDeliveryMessage } from '@/lib/pincode';
import { getSTCourierDeliveryEstimate } from '@/lib/deliveryEstimator';
import { imageNeedsUnoptimized } from '@/lib/productImage';
import { getCartItemStockState, anyCartItemBlocking } from '@/lib/cartStock';
import { MIN_BOOKS_PER_ORDER, booksUntilMinOrder, minOrderCheckoutMessage, cartHasCombo, effectiveBookCount } from '@/lib/deliveryRules';
import { Header } from '@/components/layout/Header';
import { AnnouncementBar } from '@/components/layout/AnnouncementBar';
import { Footer } from '@/components/layout/Footer';
import { IS_CHECKOUT_PAUSED, CHECKOUT_PAUSE_MESSAGE } from '@/lib/checkoutConstants';

export default function CartPage() {
  const router = useRouter();
  const {
    cart,
    products,
    updateQty,
    removeFromCart,
    addToCart,
    cartTotal,
    setIsCheckoutOpen,
    user,
    setIsAuthOpen,
    setCheckoutTotal,
    saveForLater,
    savedForLater,
    moveToCartFromSaved,
    cartCount,
    shippingFee,
    cartGrandTotal,
    validateCartStock,
    showToast,
    isCheckoutPaused,
    checkoutPauseMessage,
  } = useStore();
  const [pincode, setPincode] = useState('600012');
  const [pincodeMsg, setPincodeMsg] = useState('✓ Deliverable via ST Courier — usually 2–3 days in Tamil Nadu.');
  const [pincodeOk, setPincodeOk] = useState(true);
  const hasBlockingItem = anyCartItemBlocking(cart, products);
  const isComboInCart = cartHasCombo(cart);
  const booksNeeded = booksUntilMinOrder(cart);
  const minOrderMsg = minOrderCheckoutMessage(cart);

  // Dynamic detection of academic class for same-standard upsells
  const detectedClass = useMemo(() => {
    for (const item of cart) {
      const cls = item.cls || '';
      if (cls) return cls;
      const match = (item.title || '').match(/(6th|7th|8th|9th|10th|11th|12th)/i);
      if (match) return match[0];
    }
    return '10th';
  }, [cart]);

  const sameClassSuggestions = useMemo(() => {
    if (!products || products.length === 0) return [];
    return products
      .filter((p: any) => {
        if (cart.some((c) => c.id === p.id)) return false;
        if (p.inStock === false) return false;
        const pCls = p.cls || (p.title || '').match(/(6th|7th|8th|9th|10th|11th|12th)/i)?.[0] || '';
        return pCls.toLowerCase() === detectedClass.toLowerCase();
      })
      .slice(0, 3);
  }, [detectedClass, products, cart]);

  const freeDeliveryProgress = isComboInCart ? 100 : Math.min(100, Math.round((cartCount / 5) * 100));

  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Instant stock re-check the moment a customer opens the cart page.
  useEffect(() => {
    void validateCartStock();
     
  }, []);

  const totalMrp = cart.reduce((sum, item) => sum + (item.mrp || item.price + 40) * item.qty, 0);
  const totalDiscount = totalMrp - cartTotal;

  const handleCheckPincode = (e: React.FormEvent) => {
    e.preventDefault();
    const result = pincodeDeliveryMessage(pincode);
    setPincodeOk(result.ok);
    if (result.ok) {
      const estimate = getSTCourierDeliveryEstimate(
        result.region === 'tn' || result.region === 'puducherry' ? 'Tamil Nadu' : 'Other State'
      );
      setPincodeMsg(`✓ ${result.message} Est. ${estimate.formattedDate}.`);
    } else {
      setPincodeMsg(`⚠️ ${result.message}`);
    }
  };

  if (!mounted) {
    return (
      <main className="min-h-screen bg-slate-50 flex flex-col page-mobile-nav">
        <AnnouncementBar />
        <Header />
        <div className="max-w-7xl mx-auto px-4 py-8 flex-1 w-full pb-36 lg:pb-8">
          <div className="h-8 w-48 bg-slate-200 rounded-lg animate-pulse mb-8" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 space-y-4">
              {[1, 2].map((i) => (
                <div key={i} className="bg-white border border-slate-200 rounded-2xl p-6 flex gap-6 items-center animate-pulse">
                  <div className="w-20 h-20 bg-slate-100 rounded-xl shrink-0" />
                  <div className="flex-1 space-y-2 py-1">
                    <div className="h-4 w-3/4 bg-slate-100 rounded" />
                    <div className="h-3 w-1/3 bg-slate-100 rounded" />
                    <div className="h-8 w-24 bg-slate-100 rounded-lg mt-3" />
                  </div>
                </div>
              ))}
            </div>
            <div className="lg:col-span-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 animate-pulse">
                <div className="h-5 w-32 bg-slate-100 rounded" />
                <div className="h-20 bg-slate-50 rounded-xl" />
                <div className="h-12 bg-slate-200 rounded-xl" />
              </div>
            </div>
          </div>
        </div>
        <Footer />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 flex flex-col page-mobile-nav">
      <AnnouncementBar />
      <Header />

      <div className="max-w-7xl mx-auto px-4 py-8 flex-1 w-full pb-36 lg:pb-8">
        <div className="flex items-center gap-2 mb-6">
          <Link href="/" className="text-xs font-bold text-slate-500 hover:text-blue-600 flex items-center gap-1 min-h-11">
            <ArrowLeft className="w-4 h-4" />
            <span>Continue Shopping</span>
          </Link>
        </div>

        <h1 className="font-heading font-black text-2xl md:text-3xl text-[#001B3A] mb-8">
          Shopping Cart ({cart.length} items)
        </h1>

        {cart.length === 0 && savedForLater.length === 0 ? (
          <div className="space-y-10">
            <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-12 text-center text-slate-500 max-w-xl mx-auto shadow-sm">
              <div className="w-20 h-20 rounded-3xl bg-blue-50 border border-blue-200 text-[#0044AA] flex items-center justify-center mx-auto mb-5 shadow-inner">
                <ShoppingBag className="w-10 h-10" />
              </div>
              <h2 className="font-heading font-black text-xl sm:text-2xl text-[#001B3A] mb-2">
                Your Cart Is Waiting for Something Special
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto mb-6 leading-relaxed">
                Discover our official Tamil Nadu State Board (Samacheer Kalvi) exam preparation guides and find the perfect books for your studies.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center max-w-sm mx-auto">
                <Link
                  href="/search"
                  className="flex-1 bg-[#001B3A] hover:bg-blue-900 active:scale-98 text-white font-bold text-xs px-6 py-3.5 rounded-xl shadow-md transition-all uppercase tracking-wider min-h-12 flex items-center justify-center gap-2"
                >
                  <BookOpen className="w-4 h-4" />
                  Explore Books
                </Link>
                <Link
                  href="/"
                  className="flex-1 bg-amber-400 hover:bg-amber-500 active:scale-98 text-[#001B3A] font-extrabold text-xs px-6 py-3.5 rounded-xl shadow-md transition-all uppercase tracking-wider min-h-12 flex items-center justify-center border border-amber-300"
                >
                  Continue Shopping
                </Link>
              </div>
            </div>

            {/* Recommended Guides for Empty Cart */}
            {products && products.length > 0 && (
              <div className="max-w-5xl mx-auto">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <h3 className="font-heading font-black text-base text-slate-900">
                      Popular 10th Standard Guides
                    </h3>
                  </div>
                  <Link href="/search?class=10th" className="text-xs font-bold text-blue-600 hover:underline">
                    View all 10th guides →
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                  {products
                    .filter((p: any) => p.inStock !== false)
                    .slice(0, 4)
                    .map((item: any) => (
                      <div
                        key={item.id}
                        className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-col justify-between shadow-2xs hover:shadow-md transition-shadow"
                      >
                        <div>
                          <div className="w-full h-36 bg-slate-50 rounded-xl mb-2.5 flex items-center justify-center p-2 overflow-hidden">
                            <Image
                              src={item.image || 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?auto=format&fit=crop&w=400&q=80'}
                              alt={item.title}
                              width={120}
                              height={140}
                              className="max-h-full max-w-full object-contain"
                              unoptimized={imageNeedsUnoptimized(item.image || '')}
                            />
                          </div>
                          <h4 className="font-bold text-xs text-slate-900 line-clamp-2 leading-snug mb-1">
                            {item.title}
                          </h4>
                          <span className="text-[11px] font-black text-[#001B3A] block mb-2">
                            ₹{item.price || item.discountPrice}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            addToCart(item, 1);
                            showToast(`Added ${item.title} to cart`);
                          }}
                          className="w-full py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px] rounded-lg transition-colors cursor-pointer"
                        >
                          + Add to Cart
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 space-y-4">
              {/* Dynamic Delivery & MOQ Progress Bar */}
              <div className="bg-gradient-to-r from-blue-50 via-indigo-50/40 to-amber-50/50 border border-blue-200/80 rounded-2xl p-4 sm:p-5 shadow-xs">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 bg-[#0044AA] text-white rounded-lg">
                      <Truck className="w-4 h-4 text-amber-300" />
                    </span>
                    <span className="font-heading font-black text-xs sm:text-sm text-[#001B3A]">
                      {isComboInCart ? (
                        <span className="text-emerald-700 flex items-center gap-1 font-bold">
                          <CheckCircle2 className="w-4 h-4 inline text-emerald-600" /> 🎁 Combo Pack: FREE Doorstep Delivery Unlocked!
                        </span>
                      ) : cartCount < MIN_BOOKS_PER_ORDER ? (
                        <>Add <span className="text-amber-600 font-extrabold">{booksNeeded}</span> more guide{booksNeeded === 1 ? '' : 's'} for Minimum Order ({MIN_BOOKS_PER_ORDER} books)</>
                      ) : cartCount === 4 ? (
                        <>Add <span className="text-emerald-600 font-extrabold">1</span> more guide to unlock <span className="text-emerald-700">FREE Delivery</span>!</>
                      ) : (
                        <span className="text-emerald-700 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4 inline" /> FREE Delivery Unlocked Across Tamil Nadu!
                        </span>
                      )}
                    </span>
                  </div>
                  <span className="text-[11px] font-black text-slate-600 bg-white/90 border border-slate-200 px-2 py-0.5 rounded-md">
                    {isComboInCart ? 'Combo Pack' : `${cartCount}/5 Books`}
                  </span>
                </div>

                <div className="w-full bg-slate-200/80 rounded-full h-2.5 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 rounded-full ${
                      isComboInCart || cartCount >= 5
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                        : cartCount === 4
                        ? 'bg-gradient-to-r from-blue-500 to-emerald-500'
                        : 'bg-gradient-to-r from-amber-400 to-blue-600'
                    }`}
                    style={{ width: `${Math.max(10, freeDeliveryProgress)}%` }}
                  />
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xs">
                <div className="flex items-center gap-3">
                  <MapPin className="w-5 h-5 text-blue-600 flex-shrink-0" />
                  <div>
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-2">
                      <span>Deliver to:</span>
                      <span className="text-blue-700">{pincode}</span>
                    </div>
                    {pincodeMsg && (
                      <span
                        className={`text-[11px] font-bold flex items-center gap-1 mt-0.5 ${
                          pincodeOk ? 'text-emerald-600' : 'text-red-600'
                        }`}
                      >
                        {pincodeOk && <Check className="w-3.5 h-3.5" />}
                        {pincodeMsg}
                      </span>
                    )}
                  </div>
                </div>

                <form onSubmit={handleCheckPincode} className="flex gap-2 w-full sm:w-auto">
                  <input
                    type="text"
                    maxLength={6}
                    inputMode="numeric"
                    placeholder="Enter Pincode..."
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    className="px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-xs outline-none focus:border-blue-600 w-32 min-h-11"
                  />
                  <button
                    type="submit"
                    className="bg-[#001B3A] hover:bg-blue-600 text-white font-bold text-xs px-4 py-2.5 rounded-lg transition-colors min-h-11"
                  >
                    Check
                  </button>
                </form>
              </div>

              {cart.map((item) => {
                const stockState = getCartItemStockState(item, products);
                const itemCompositeKey = `${item.id}::${item.selectedMedium || 'default'}`;
                return (
                  <div
                    key={itemCompositeKey}
                    className={`bg-white border rounded-2xl p-4 sm:p-6 flex gap-4 sm:gap-6 items-center shadow-xs ${
                      stockState.blocking ? 'border-red-300' : 'border-slate-200'
                    }`}
                  >
                    <Link
                      href={`/products/${item.slug || item.id}`}
                      className="flex-shrink-0 group/img block rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      title={`View ${item.title}`}
                    >
                      <Image
                        src={item.image || '/logo.png'}
                        alt={item.title}
                        width={80}
                        height={80}
                        className="w-20 h-20 object-contain bg-slate-50 border border-slate-200 rounded-xl p-2 flex-shrink-0 group-hover/img:scale-105 group-hover/img:border-blue-400 group-hover/img:shadow-sm transition-all duration-200 cursor-pointer"
                        unoptimized={imageNeedsUnoptimized(item.image || '')}
                      />
                    </Link>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <span className="text-[10px] font-bold text-blue-600 uppercase">{item.cls} Standard</span>
                        {item.selectedMedium && (
                          <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded ${
                            item.selectedMedium.toLowerCase().includes('tamil')
                              ? 'bg-amber-100 text-amber-900 border border-amber-200'
                              : 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                          }`}>
                            {item.selectedMedium}
                          </span>
                        )}
                      </div>
                      <h3 className="font-heading font-bold text-sm text-[#001B3A] truncate">
                        <Link
                          href={`/products/${item.slug || item.id}`}
                          className="hover:text-blue-600 hover:underline transition-colors focus:outline-none focus:ring-1 focus:ring-blue-500 rounded"
                          title={`View ${item.title}`}
                        >
                          {item.title}
                        </Link>
                      </h3>

                      <div className="flex items-baseline gap-2 mt-1">
                        <span className="font-black text-base text-slate-900">₹{item.price}</span>
                        {item.mrp && item.mrp > item.price && (
                          <span className="text-xs text-slate-400 line-through">₹{item.mrp}</span>
                        )}
                      </div>

                      {stockState.mediumInvalid ? (
                        <p className="text-[11px] font-bold text-red-600 mt-1.5 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" /> {item.selectedMedium || 'Selected medium'} is no longer available for this book — remove to continue
                        </p>
                      ) : !stockState.inStock ? (
                        <p className="text-[11px] font-bold text-red-600 mt-1.5 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" /> Out of stock — remove this item to continue
                        </p>
                      ) : stockState.overLimit ? (
                        <p className="text-[11px] font-bold text-amber-600 mt-1.5 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" /> Only {stockState.stock} available — reduce quantity to {stockState.stock}
                        </p>
                      ) : null}

                      <div className="flex items-center gap-3 mt-3 flex-wrap">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => updateQty(item.id, -1, item.selectedMedium)}
                            className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 font-bold flex items-center justify-center hover:bg-slate-200"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="text-xs font-bold w-6 text-center">{item.qty}</span>
                          <button
                            onClick={() => updateQty(item.id, 1, item.selectedMedium)}
                            disabled={!stockState.inStock || stockState.atLimit}
                            className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 font-bold flex items-center justify-center hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        <button
                          onClick={() => saveForLater(item.id, item.selectedMedium)}
                          className="text-blue-600 hover:text-blue-800 text-xs font-semibold flex items-center gap-1 min-h-11 px-2"
                        >
                          <Bookmark className="w-4 h-4" />
                          Save for later
                        </button>
                        <button
                          onClick={() => removeFromCart(item.id, item.selectedMedium)}
                          className="text-red-500 hover:text-red-700 text-xs font-semibold flex items-center gap-1 ml-auto min-h-11 px-2"
                        >
                          <Trash2 className="w-4 h-4" />
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Same-Standard Quick-Add Recommendations ("Complete Your Class Set") */}
              {sameClassSuggestions.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <h3 className="font-heading font-black text-xs sm:text-sm text-[#001B3A] uppercase tracking-wider">
                        Complete Your Class {detectedClass.toUpperCase()} Set
                      </h3>
                    </div>
                    <span className="text-[10px] font-bold text-slate-400">Add to reach 4+ books</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    {sameClassSuggestions.map((book: any) => {
                      const bookHref = `/products/${book.slug || book.id}`;
                      return (
                        <div
                          key={book.id}
                          className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-100 bg-slate-50/50 hover:bg-white hover:border-blue-200 transition-all"
                        >
                          <Link
                            href={bookHref}
                            className="relative w-12 h-14 rounded-lg overflow-hidden bg-white border border-slate-200 flex-shrink-0 group/rec block hover:border-blue-400 transition-colors"
                            title={`View ${book.title}`}
                          >
                            <Image
                              src={book.image || book.cover_image || '/logo.png'}
                              alt={book.title}
                              fill
                              className="object-cover group-hover/rec:scale-105 transition-transform duration-200"
                              unoptimized={imageNeedsUnoptimized(book.image || book.cover_image || '')}
                            />
                          </Link>

                          <div className="flex-1 min-w-0">
                            <Link
                              href={bookHref}
                              className="text-[11px] font-bold text-slate-800 truncate leading-tight hover:text-blue-600 block transition-colors"
                              title={`View ${book.title}`}
                            >
                              {book.title}
                            </Link>
                            <p className="text-xs font-black text-[#001B3A] mt-0.5">
                              ₹{book.price || book.discount_price}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                addToCart(book);
                                showToast(`Added ${book.title} to your cart!`);
                              }}
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-black text-white bg-[#0044AA] hover:bg-[#001B3A] px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                            >
                              <Plus className="w-2.5 h-2.5" />
                              <span>Add</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {savedForLater.length > 0 && (
                <div className="pt-4 space-y-3">
                  <h2 className="font-heading font-bold text-sm text-slate-700 uppercase tracking-wider">
                    Saved for later ({savedForLater.length})
                  </h2>
                  {savedForLater.map((item) => {
                    const savedHref = `/products/${item.slug || item.id}`;
                    return (
                      <div
                        key={`${item.id}::${item.selectedMedium || 'default'}`}
                        className="bg-white border border-dashed border-slate-200 rounded-2xl p-4 flex gap-4 items-center"
                      >
                        <Link
                          href={savedHref}
                          className="flex-shrink-0 group/saved block rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                          title={`View ${item.title}`}
                        >
                          <Image
                            src={item.image || '/logo.png'}
                            alt={item.title}
                            width={64}
                            height={64}
                            className="w-16 h-16 object-contain bg-slate-50 rounded-lg border border-slate-200 group-hover/saved:scale-105 group-hover/saved:border-blue-400 transition-all duration-200 cursor-pointer"
                            unoptimized={imageNeedsUnoptimized(item.image || '')}
                          />
                        </Link>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="font-bold text-sm text-[#001B3A] truncate">
                              <Link
                                href={savedHref}
                                className="hover:text-blue-600 hover:underline transition-colors"
                                title={`View ${item.title}`}
                              >
                                {item.title}
                              </Link>
                            </h4>
                            {item.selectedMedium && (
                              <span className="text-[9px] font-bold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">
                                {item.selectedMedium}
                              </span>
                            )}
                          </div>
                        <p className="text-xs text-slate-500">₹{item.price}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => moveToCartFromSaved(item.id, item.selectedMedium)}
                        className="text-xs font-extrabold text-white bg-[#0044AA] px-3 py-2 rounded-lg cursor-pointer"
                      >
                        Move to cart
                      </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <div className="lg:col-span-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs sticky top-24 space-y-4">
                  <h3 className="font-heading font-extrabold text-base text-[#001B3A] uppercase tracking-wider pb-3 border-b border-slate-100">
                    PRICE DETAILS
                  </h3>

                  <div className="space-y-3 text-xs border-b border-slate-200 pb-4">
                    <div className="flex justify-between text-slate-600">
                      <span>Price ({cart.length} items):</span>
                      <span className="font-bold text-slate-800">₹{totalMrp}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Discount Savings:</span>
                      <span className="font-bold text-emerald-600">- ₹{totalDiscount}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Charges:</span>
                      <span className={shippingFee === 0 ? 'font-bold text-emerald-600' : 'font-bold text-slate-800'}>
                        {shippingFee === 0 ? 'FREE' : `₹${shippingFee}`}
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-between items-baseline font-black text-lg text-[#001B3A]">
                    <span>Total Amount:</span>
                    <span>₹{cartGrandTotal}</span>
                  </div>

                  {totalDiscount > 0 && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-800 font-bold flex items-center gap-2">
                      <Tag className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                      <span>You will save ₹{totalDiscount} on this order!</span>
                    </div>
                  )}

                  {isCheckoutPaused && (
                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-900 font-bold flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <span>{checkoutPauseMessage || CHECKOUT_PAUSE_MESSAGE}</span>
                    </div>
                  )}

                  <button
                    onClick={async () => {
                      if (isCheckoutPaused) {
                        showToast(checkoutPauseMessage || CHECKOUT_PAUSE_MESSAGE);
                        return;
                      }
                      if (!user) {
                        setIsAuthOpen(true);
                        return;
                      }
                      if (!pincodeOk || hasBlockingItem || booksNeeded > 0) {
                        return;
                      }
                      const clean = await validateCartStock();
                      if (!clean) return;
                      setCheckoutTotal(cartGrandTotal);
                      setIsCheckoutOpen(true);
                      router.push('/checkout');
                    }}
                    disabled={isCheckoutPaused || !pincodeOk || hasBlockingItem || booksNeeded > 0}
                    className="w-full bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 disabled:opacity-50 text-[#001B3A] font-extrabold text-xs py-3.5 rounded-xl shadow-md uppercase tracking-wider transition-colors min-h-12"
                  >
                    {isCheckoutPaused
                      ? 'CHECKOUT TEMPORARILY PAUSED'
                      : booksNeeded > 0
                      ? `Add ${booksNeeded} more book${booksNeeded === 1 ? '' : 's'} (min ${MIN_BOOKS_PER_ORDER})`
                      : 'PLACE ORDER'}
                  </button>
                  {minOrderMsg && (
                    <p className="text-[10px] text-center text-amber-800 font-medium bg-amber-50 border border-amber-200 rounded-lg p-2">
                      {minOrderMsg}
                    </p>
                  )}
                  {!user && (
                    <p className="text-[10px] text-center text-slate-500 font-medium">Sign in to place an order (Google, Phone OTP, or Email)</p>
                  )}
                  {!pincodeOk && (
                    <p className="text-[10px] text-center text-red-600 font-medium">Check a serviceable pincode first</p>
                  )}
                  {hasBlockingItem && (
                    <p className="text-[10px] text-center text-red-600 font-bold flex items-center justify-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> Remove or fix out-of-stock items above
                    </p>
                  )}

                  <div className="pt-2 text-[11px] text-slate-500 space-y-2 border-t border-slate-100">
                    <div className="flex items-center gap-2 text-slate-700 font-bold">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>100% Original Book Guarantee</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-600 font-medium">
                      <Truck className="w-4 h-4 text-blue-600" />
                      <span>Express Dispatch via ST Courier</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <Footer />

      {/* Mobile sticky checkout bar */}
      {cart.length > 0 && (
        <div
          className="fixed inset-x-0 z-40 lg:hidden border-t border-slate-200 bg-white/95 backdrop-blur-md p-3 shadow-2xl"
          style={{ bottom: 'calc(var(--bottom-nav-height) + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex items-center gap-3 max-w-7xl mx-auto">
            <div className="min-w-0">
              <p className="text-[10px] font-bold text-slate-500 uppercase">Total</p>
              <p className="font-black text-lg text-[#001B3A] leading-none">₹{cartGrandTotal}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!user) {
                  setIsAuthOpen(true);
                  return;
                }
                if (!pincodeOk || hasBlockingItem || booksNeeded > 0) return;
                const clean = await validateCartStock();
                if (!clean) return;
                setCheckoutTotal(cartGrandTotal);
                setIsCheckoutOpen(true);
                router.push('/checkout');
              }}
              disabled={!pincodeOk || hasBlockingItem || booksNeeded > 0}
              className="flex-1 bg-gradient-to-r from-amber-400 to-amber-500 disabled:opacity-50 text-[#001B3A] font-extrabold text-xs py-3.5 rounded-xl uppercase tracking-wider min-h-12 touch-manipulation"
            >
              {booksNeeded > 0
                ? `Add ${booksNeeded} more guide${booksNeeded === 1 ? '' : 's'}`
                : 'PLACE ORDER'}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
