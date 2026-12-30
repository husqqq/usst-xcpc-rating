import { useEffect, useState } from 'react'
import { ErrorCard, Pagination, useOverviewRequest } from '../components/Pagination'
import { HeroCover } from '../components/HeroCover'
import { HomeSider } from '../components/HomeSider'
import { MomentCard, MomentComposer, useMomentsFeed } from '../components/MomentFeed'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { useAuth } from '../context/AuthContext'

export function MomentsPage() {
  const { user, sessionVersion } = useAuth()
  const { data: overview, error: overviewError, loading: overviewLoading } = useOverviewRequest()
  const [mineOnly, setMineOnly] = useState(false)

  useEffect(() => {
    setMineOnly(false)
  }, [sessionVersion])

  const feed = useMomentsFeed({
    mine: mineOnly && !!user,
    pageSize: 30,
  })

  const cover = (
    <HeroCover scope="plaza" presetKey="sunset-campus" compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round max-w-full break-words text-2xl font-extrabold tracking-widest sm:text-4xl">
        杂谈 · 动态
      </h1>
      <p
        className="motion-rise shadow-text mt-3 text-sm tracking-wider text-white/90"
        style={{ '--i': 1 } as React.CSSProperties}
      >
        = 随手记录训练瞬间、灵感碎片与日常吐槽 =
      </p>
    </HeroCover>
  )

  const sider = (
    <HomeSider
      variant="plaza"
      statsStatus={overviewLoading ? 'loading' : overviewError ? 'error' : 'ready'}
      stats={{
        articles: overview?.total_posts ?? 0,
        categories: overview?.total_categories ?? 0,
        tags: overview?.total_tags ?? 0,
      }}
    />
  )

  return (
    <TwoColumnLayout cover={cover} sider={sider}>
      {user && <MomentComposer composer={feed.composer} />}

      {user && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setMineOnly(false)
              feed.go(1)
            }}
            className={`rounded-full px-3.5 py-1.5 font-semibold transition ${
              !mineOnly ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
            }`}
          >
            全站杂谈
          </button>
          <button
            type="button"
            onClick={() => {
              setMineOnly(true)
              feed.go(1)
            }}
            className={`rounded-full px-3.5 py-1.5 font-semibold transition ${
              mineOnly ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
            }`}
          >
            只看我的（含仅自己可见）
          </button>
        </div>
      )}

      <div className="space-y-4">
        <ErrorCard error={overviewError} />
        <ErrorCard error={feed.listError || feed.feedError} />
        {feed.loading ? (
          <div className="koharu-surface h-40 animate-pulse rounded-2xl opacity-70" />
        ) : feed.moments.length > 0 ? (
          feed.moments.map((m, i) => (
            <MomentCard
              key={m.id}
              moment={m}
              index={i}
              liking={feed.isLiking(m.id)}
              deleting={feed.isDeleting(m.id)}
              onToggleLike={feed.toggleLike}
              onDelete={feed.deleteMoment}
            />
          ))
        ) : (
          <div className="koharu-surface rounded-2xl py-16 text-center text-sm text-[hsl(var(--muted-foreground))]">
            还没有杂谈动态，快来发布第一条吧 ✨
          </div>
        )}
      </div>
      <Pagination data={feed.data} />
    </TwoColumnLayout>
  )
}
