import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <section className="mx-auto max-w-3xl">
      <p className="text-xs tracking-widest text-accent uppercase">404</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">页面不存在</h1>
      <p className="mt-2 text-sm text-muted">该地址没有对应的页面，可能是链接过期或输入有误。</p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-lg border border-line px-4 py-2 text-sm hover:bg-surface-2"
      >
        回到今日
      </Link>
    </section>
  );
}
