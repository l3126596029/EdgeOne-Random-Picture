import { getImages } from '@/lib/images';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { ImageMeta } from '@/types';

const VALID_TYPES = new Set(['pc', 'mobile', 'phone']);

// 分类 = public/images/ 下的一级目录名；根目录散图没有分类
function categoryOf(img: ImageMeta): string | null {
  const slash = img.src.indexOf('/');
  return slash > 0 ? img.src.slice(0, slash) : null;
}

function parseCategories(raw: string | null): string[] | null {
  if (raw === null) return null;
  return [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))];
}

// FNV-1a 32 位：同一个 k 稳定映射到同一张图，不同 k 尽量落到不同位置
function hashKey(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const typeParam = searchParams.get('type');
    const excludeParam = searchParams.get('exclude');
    const categoryParam = searchParams.get('category');
    const key = searchParams.get('k') || '';
    const { pc, mobile } = getImages();

    const categories = parseCategories(categoryParam);
    if (categories !== null) {
      if (categories.length === 0) {
        return NextResponse.json({ error: 'category 不能为空' }, { status: 400 });
      }
      const available = [...new Set([...pc, ...mobile].map(categoryOf).filter((c): c is string => c !== null))].sort();
      const unknown = categories.filter(name => !available.includes(name));
      if (unknown.length > 0) {
        return NextResponse.json(
          { error: `Unknown category: ${unknown.join(', ')}`, categories: available },
          { status: 400 }
        );
      }
    }

    const inCategories = (img: ImageMeta) =>
      categories === null || categories.includes(categoryOf(img) || '');

    const pcList = pc.filter(inCategories);
    const mobileList = mobile.filter(inCategories);

    let list: ImageMeta[];
    let fallbackList: ImageMeta[];

    if (typeParam === 'pc') {
      list = pcList;
      fallbackList = mobileList;
    } else if (typeParam === 'mobile' || typeParam === 'phone') {
      list = mobileList;
      fallbackList = pcList;
    } else if (typeParam && !VALID_TYPES.has(typeParam)) {
      return NextResponse.json(
        { error: `Invalid type "${typeParam}". Valid values: pc, mobile` },
        { status: 400 }
      );
    } else {
      // 无类型参数时，通过 User-Agent 智能识别设备
      const userAgent = request.headers.get('user-agent') || '';
      const isMobileDevice = /mobile|android|iphone|ipad|ipod/i.test(userAgent);
      list = isMobileDevice ? mobileList : pcList;
      fallbackList = isMobileDevice ? pcList : mobileList;
    }

    // 排除指定图片
    if (excludeParam) {
      const excludeSet = new Set(excludeParam.split(',').map(s => s.trim()));
      list = list.filter(img => !excludeSet.has(img.src));
      fallbackList = fallbackList.filter(img => !excludeSet.has(img.src));
    }

    // 如果指定类型无图片，回退到另一类型
    if (list.length === 0) {
      list = fallbackList;
    }

    if (list.length === 0) {
      return NextResponse.json(
        { error: 'No images found' },
        { status: 404 }
      );
    }

    let randomImage: ImageMeta;
    if (key) {
      // 按 src 排序后再取模，保证不同构建/文件系统顺序下同一个 k 结果稳定
      const sorted = [...list].sort((a, b) => (a.src < b.src ? -1 : a.src > b.src ? 1 : 0));
      randomImage = sorted[hashKey(key) % sorted.length];
    } else {
      randomImage = list[Math.floor(Math.random() * list.length)];
    }
    const imageUrl = `/images/${encodeURI(randomImage.src)}`;

    // JSON 模式
    if (searchParams.get('redirect') === 'false') {
      return NextResponse.json({
        url: imageUrl,
        width: randomImage.width,
        height: randomImage.height,
        size: randomImage.size,
        mtime: randomImage.mtime,
      });
    }

    // 重定向模式
    // 带 k 时结果是确定的，允许浏览器/边缘缓存，减少函数调用；不带 k 每次随机，禁止缓存
    const cacheControl = key
      ? 'public, max-age=86400, s-maxage=86400'
      : 'no-cache, no-store, must-revalidate';
    return new Response(null, {
      status: 302,
      headers: {
        'Location': imageUrl,
        'Cache-Control': cacheControl,
        'Vary': 'User-Agent',
      },
    });
  } catch (error) {
    console.error('[/api/random] Error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
