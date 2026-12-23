import { useEffect, useState } from 'react';
import { Heart, Images, LayoutList, MessageCircle, Newspaper, Plus, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDay } from '../../../shared/format.ts';
import { NewsCover } from '../../components/NewsCover';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import type { NewsListResponse, NewsPostSummary } from '../../../shared/newsApi';
import { EmptyState as Empty, ErrorNote, Loading } from '../../components/States';
import { PageHeader } from './ui';
import { useDebounced } from './useDebounced';

function PostCard({ post }: { post: NewsPostSummary }) {
  return (
    <Link
      to={`/news/${post.id}`}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] focus-visible:ring-offset-2"
    >
      <Card className="h-full overflow-hidden transition-colors hover:border-[#CC1F1F]/40">
        <NewsCover url={post.cover?.url} className="aspect-[16/9] w-full" />
        <div className="px-5 py-4">
          <p className="text-xs text-gray-500">
            {formatDay(post.createdAt)}
            {post.author && ` · ${post.author.name}`}
          </p>
          <h2 className="mt-1 text-base font-semibold text-gray-900 break-words">{post.title}</h2>
          {post.excerpt && <p className="mt-1 text-sm text-gray-600 break-words">{post.excerpt}</p>}
          <div className="mt-3 flex items-center gap-4 text-xs text-gray-500">
            <span className={`inline-flex items-center gap-1 ${post.likedByMe ? 'text-[#CC1F1F]' : ''}`}>
              <Heart size={14} fill={post.likedByMe ? 'currentColor' : 'none'} aria-hidden="true" />
              {post.likeCount}
              <span className="sr-only">likes</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <MessageCircle size={14} aria-hidden="true" />
              {post.commentCount}
              <span className="sr-only">comments</span>
            </span>
            {post.imageCount > 1 && (
              <span className="inline-flex items-center gap-1">
                <Images size={14} aria-hidden="true" />
                {post.imageCount}
                <span className="sr-only">photos</span>
              </span>
            )}
          </div>
        </div>
      </Card>
    </Link>
  );
}

export function NewsList() {
  const navigate = useNavigate();
  const [pages, setPages] = useState<NewsListResponse[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const query = q ? `&q=${encodeURIComponent(q)}` : '';
  // The search the shown posts belong to (the last results stay while the next search loads).
  const [shownQuery, setShownQuery] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<NewsListResponse>(`/api/news?${query.slice(1)}`, { signal: controller.signal })
      .then((first) => {
        setPages([first]);
        setShownQuery(query);
        setError(null);
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message);
      });
    return () => controller.abort();
  }, [query]);

  const first = pages[0];
  const last = pages[pages.length - 1];
  const posts = pages.flatMap((p) => p.posts);

  const loadMore = async () => {
    if (!last?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = await api<NewsListResponse>(`/api/news?before=${encodeURIComponent(last.nextCursor)}${shownQuery}`);
      setPages((p) => [...p, next]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="News"
        icon={Newspaper}
        actions={
          <>
            {first?.canPublish && (
              <Button variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => navigate('/news/manage')}>
                <LayoutList size={16} />
                Manager
              </Button>
            )}
            {first?.canPublish && (
              <Button className="min-h-11 sm:min-h-0" onClick={() => navigate('/news/new')}>
                <Plus size={16} />
                New post
              </Button>
            )}
          </>
        }
      >
        Company events and welcomes, with photos, comments and likes.
      </PageHeader>
      <div className="sm:max-w-sm">
        <Input id="news-search" type="search" aria-label="Search news" placeholder="Search news…" leftIcon={<Search size={16} />} value={search} onChange={(e) => setSearch(e.target.value)} className="text-base sm:text-sm" />
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!first && !error && <Loading />}
      {first && !posts.length && (
        <Card>
          {shownQuery ? <Empty>No news matches your search.</Empty> : <Empty>No news yet.{first.canPublish && ' Publish the first post with “New post”.'}</Empty>}
        </Card>
      )}
      {posts.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      )}
      {last?.nextCursor && (
        <div className="flex justify-center">
          <Button variant="secondary" className="min-h-11 sm:min-h-0" isLoading={loadingMore} onClick={loadMore}>
            Load older posts
          </Button>
        </div>
      )}
    </div>
  );
}
