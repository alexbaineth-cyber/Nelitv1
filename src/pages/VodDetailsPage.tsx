import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Play,
  Bookmark,
  Share2,
  Star,
  ExternalLink,
  Check,
  Globe,
  Loader2,
  ListVideo,
} from 'lucide-react';
import type { VodEpisode, VodItem } from '../types/vod.ts';
import {
  fetchVodItemDetail,
  isInMyList,
  toggleMyList,
} from '../lib/vodApi.ts';

interface VodDetailsPageProps {
  itemId: string;
  initialItem?: VodItem | null;
  onBack: () => void;
  onPlay: (item: VodItem, episode?: VodEpisode) => void;
  onSelectRelated: (item: VodItem) => void;
}

export const VodDetailsPage: React.FC<VodDetailsPageProps> = ({
  itemId,
  initialItem,
  onBack,
  onPlay,
  onSelectRelated,
}) => {
  const [item, setItem] = useState<VodItem | null>(initialItem || null);
  const [related, setRelated] = useState<VodItem[]>([]);
  const [loading, setLoading] = useState(!initialItem || initialItem.id !== itemId);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [saved, setSaved] = useState<boolean>(() => isInMyList(itemId));
  const [copied, setCopied] = useState<boolean>(false);
  const [langView, setLangView] = useState<'en' | 'sw'>('en');

  useEffect(() => {
    const controller = new AbortController();
    setSaved(isInMyList(itemId));
    setLoading(!initialItem || initialItem.id !== itemId);
    if (initialItem && initialItem.id === itemId) {
      setItem(initialItem);
      setSelectedSeason(initialItem.seasons?.[0]?.seasonNumber || 1);
    }

    fetchVodItemDetail(itemId, controller.signal)
      .then((res) => {
        if (!res?.success || !res.item) return;
        setItem(res.item);
        setRelated(res.related || []);
        setSelectedSeason(res.item.seasons?.[0]?.seasonNumber || 1);
      })
      .catch(() => {})
      .finally(() => setLoading(false));

    window.scrollTo({ top: 0, behavior: 'auto' });
    return () => controller.abort();
  }, [itemId, initialItem]);

  const seasons = useMemo(() => {
    if (!item) return [];
    if (item.seasons && item.seasons.length > 0) return item.seasons;
    return [
      {
        seasonNumber: 1,
        label: 'Season 1',
        episodes: item.episodes || [],
      },
    ];
  }, [item]);

  const seasonEpisodes = useMemo(() => {
    const found = seasons.find((s) => s.seasonNumber === selectedSeason) || seasons[0];
    return found?.episodes || [];
  }, [seasons, selectedSeason]);

  const handleToggleSave = () => {
    if (!item) return;
    setSaved(toggleMyList(item));
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/vod/${encodeURIComponent(itemId)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item?.title || 'Watch on NeliTv', url: shareUrl });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  if (loading && !item) {
    return (
      <div className="min-h-screen bg-[#0A0A0F] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#F41E83]" />
      </div>
    );
  }

  if (!item) {
    return (
      <div className="min-h-screen bg-[#0A0A0F] text-slate-100 flex flex-col items-center justify-center gap-4 px-4">
        <p className="text-base font-semibold">Title not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-lg bg-[#F41E83] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      </div>
    );
  }

  const displayTitle = langView === 'sw' && item.titleSw ? item.titleSw : item.title;
  const displaySynopsis =
    langView === 'sw' && item.synopsisSw
      ? item.synopsisSw
      : item.synopsis || item.originalSynopsis;
  const hasMultipleEpisodes = item.episodes.length > 1;
  const typeLabel =
    item.contentType === 'short_drama'
      ? 'Short Drama'
      : item.contentType === 'anime'
      ? 'Anime'
      : item.contentType === 'series'
      ? 'Series'
      : 'Movie';

  const countriesLabel =
    item.countries && item.countries.length > 0
      ? item.countries.join(', ')
      : item.area || 'International';

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      {/* Cinematic Backdrop Hero with Floating Poster Card */}
      <section className="relative w-full overflow-hidden border-b border-white/[0.08]">
        {(item.backdropUrl || item.posterUrl) && (
          <img
            src={item.backdropUrl || item.posterUrl}
            alt={displayTitle}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F] via-[#0A0A0F]/80 to-[#0A0A0F]/55" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0F]/95 via-[#0A0A0F]/70 to-transparent" />

        <div className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-8 pt-6 pb-10 sm:pb-14 space-y-8">
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onBack}
              className="px-3.5 py-2 rounded-lg bg-[#12121A]/90 hover:bg-white/10 border border-white/15 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <div className="flex items-center gap-2">
              {(item.titleSw || item.synopsisSw) && (
                <button
                  type="button"
                  onClick={() => setLangView((v) => (v === 'en' ? 'sw' : 'en'))}
                  className="px-3 py-2 rounded-lg bg-[#12121A]/90 hover:bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-[#F41E83]" />
                  <span>{langView === 'en' ? 'EN' : 'SW'}</span>
                </button>
              )}
              {item.trailerUrl && (
                <a
                  href={item.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-lg bg-[#12121A]/90 hover:bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#F41E83]" />
                  <span>Watch Trailer</span>
                </a>
              )}
            </div>
          </div>

          {/* Poster + Info Row */}
          <div className="flex flex-col md:flex-row gap-6 sm:gap-8 items-start">
            <div
              className={`w-40 sm:w-52 md:w-56 shrink-0 rounded-2xl overflow-hidden bg-[#12121A] border border-white/15 shadow-2xl ${
                item.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
              }`}
            >
              {item.posterUrl ? (
                <img
                  src={item.posterUrl}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-600">
                  <Play className="w-10 h-10" />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-4">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold text-slate-300">
                <span className="text-[#F41E83] font-bold">{typeLabel}</span>
                {item.ageRating === '18+' && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px] font-bold">
                    18+
                  </span>
                )}
                <span>·</span>
                <span>{countriesLabel}</span>
                {item.year && (
                  <>
                    <span>·</span>
                    <span>{item.year}</span>
                  </>
                )}
                {item.duration && (
                  <>
                    <span>·</span>
                    <span>{item.duration}</span>
                  </>
                )}
                {hasMultipleEpisodes && (
                  <>
                    <span>·</span>
                    <span>{item.episodes.length} Episodes</span>
                  </>
                )}
                {item.genres.slice(0, 2).map((g) => (
                  <React.Fragment key={g}>
                    <span>·</span>
                    <span>{g}</span>
                  </React.Fragment>
                ))}
              </div>

              <div className="space-y-1">
                <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight leading-tight">
                  {displayTitle}
                </h1>
                {item.originalTitle && item.originalTitle !== displayTitle && (
                  <p className="text-sm text-slate-400">{item.originalTitle}</p>
                )}
                {item.tagline && (
                  <p className="text-xs italic text-slate-400 pt-0.5">“{item.tagline}”</p>
                )}
              </div>

              {item.rating && (
                <div className="flex items-center gap-2 text-sm">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  <span className="font-bold text-white">{item.rating.toFixed(1)}</span>
                  <span className="text-slate-400">/ 10</span>
                  {item.voteCount && (
                    <span className="text-slate-500 text-xs">
                      · {item.voteCount.toLocaleString()} votes
                    </span>
                  )}
                </div>
              )}

              {displaySynopsis && (
                <p className="text-sm sm:text-[15px] text-slate-200 leading-relaxed max-w-3xl line-clamp-4">
                  {displaySynopsis}
                </p>
              )}

              {/* Primary Action Buttons */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onPlay(item, item.episodes[0])}
                  className="px-6 py-3 rounded-xl neli-neon-gradient neli-neon-glow hover:brightness-110 text-white font-bold text-sm inline-flex items-center gap-2 transition active:scale-[0.98] cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>{hasMultipleEpisodes ? 'Watch Ep 1' : 'Watch Now'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleSave}
                  className={`px-5 py-3 rounded-xl border text-sm font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
                    saved
                      ? 'bg-white text-[#0A0A0F] border-white'
                      : 'bg-[#12121A]/90 hover:bg-white/10 border-white/15 text-white'
                  }`}
                >
                  {saved ? <Check className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                  <span>{saved ? 'In My List' : 'My List'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleShare}
                  className="px-4 py-3 rounded-xl bg-[#12121A]/90 hover:bg-white/10 border border-white/15 text-white text-sm font-semibold inline-flex items-center gap-2 transition cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4 text-[#1ce783]" /> : <Share2 className="w-4 h-4" />}
                  <span>{copied ? 'Copied' : 'Share'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Body + Title Information Sidebar */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 pt-8 grid lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-10 min-w-0">
          {/* Episodes Section for Series / Anime / Multi-episode Short Dramas */}
          {hasMultipleEpisodes && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
                  <ListVideo className="w-5 h-5 text-[#F41E83]" />
                  <span>Episodes ({seasonEpisodes.length})</span>
                </h2>
                {seasons.length > 1 && (
                  <select
                    value={selectedSeason}
                    onChange={(e) => setSelectedSeason(Number(e.target.value))}
                    aria-label="Select season"
                    className="px-3 py-2 rounded-lg bg-[#12121A] border border-white/15 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
                  >
                    {seasons.map((s) => (
                      <option key={s.seasonNumber} value={s.seasonNumber}>
                        {s.label} ({s.episodes.length})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
                {seasonEpisodes.map((ep) => (
                  <div
                    key={ep.id}
                    className="flex items-center justify-between gap-4 p-3 sm:p-4 rounded-xl bg-[#12121A] border border-white/[0.07] hover:border-[#F41E83]/45 transition group"
                  >
                    <button
                      type="button"
                      onClick={() => onPlay(item, ep)}
                      className="flex items-center gap-3.5 min-w-0 text-left flex-1 cursor-pointer"
                    >
                      <div className="w-11 h-11 rounded-lg bg-[#0A0A0F] border border-white/10 flex items-center justify-center shrink-0 group-hover:border-[#F41E83]/60 transition">
                        <Play className="w-4 h-4 text-slate-300 group-hover:text-[#F41E83] fill-current" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-slate-400">
                          S{ep.seasonNumber} · E{ep.episodeNumber}
                        </p>
                        <p className="text-sm font-bold text-white truncate">
                          {ep.episodeNumber}. {ep.title}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {displayTitle} · {ep.format.toUpperCase()}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onPlay(item, ep)}
                      className="shrink-0 px-4 py-2 rounded-lg bg-[#F41E83] hover:bg-[#d91774] text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-white" />
                      <span>Play</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Cast Grid (TMDB Enriched) */}
          {item.cast && item.cast.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg sm:text-xl font-bold text-white">Cast</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {item.cast.map((member, idx) => (
                  <div
                    key={`${member.name}-${idx}`}
                    className="flex items-center gap-3 p-2.5 rounded-xl bg-[#12121A] border border-white/[0.07]"
                  >
                    <div className="w-12 h-12 rounded-full overflow-hidden bg-[#1b1b28] border border-white/10 shrink-0">
                      {member.profileUrl ? (
                        <img
                          src={member.profileUrl}
                          alt={member.name}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-sm font-bold text-slate-400">
                          {member.name.charAt(0)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-white truncate">
                        {member.name}
                      </p>
                      {member.character && (
                        <p className="text-[11px] text-slate-400 truncate">
                          {member.character}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Full Synopsis */}
          {displaySynopsis && (
            <section className="space-y-2.5">
              <h2 className="text-lg sm:text-xl font-bold text-white">Synopsis</h2>
              <p className="text-sm text-slate-300 leading-relaxed max-w-3xl">
                {displaySynopsis}
              </p>
            </section>
          )}
        </div>

        {/* Right Sidebar: Title Information Card */}
        <aside className="lg:col-span-4">
          <div className="rounded-2xl bg-[#12121A] border border-white/[0.08] p-5 sm:p-6 space-y-4 lg:sticky lg:top-24">
            <h2 className="text-sm font-bold text-white">Title Information</h2>
            <dl className="divide-y divide-white/[0.06] text-xs sm:text-sm">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Title</dt>
                <dd className="text-white font-semibold text-right truncate max-w-[60%]">
                  {displayTitle}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Country</dt>
                <dd className="text-white font-semibold text-right">{countriesLabel}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Genre</dt>
                <dd className="text-white font-semibold text-right">
                  {item.genres.slice(0, 3).join(', ')}
                </dd>
              </div>
              {item.year && (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-400">Year</dt>
                  <dd className="text-white font-semibold">{item.year}</dd>
                </div>
              )}
              {item.language && (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-400">Language</dt>
                  <dd className="text-white font-semibold uppercase">{item.language}</dd>
                </div>
              )}
              {(item.duration || hasMultipleEpisodes) && (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-400">
                    {hasMultipleEpisodes ? 'Episodes' : 'Duration'}
                  </dt>
                  <dd className="text-white font-semibold">
                    {hasMultipleEpisodes ? `S1 · ${item.episodes.length} Ep` : item.duration}
                  </dd>
                </div>
              )}
              {item.status && (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-400">Status</dt>
                  <dd className="text-white font-semibold">{item.status}</dd>
                </div>
              )}
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-400">Content ID</dt>
                <dd className="text-slate-200 font-mono text-xs">{item.id.toUpperCase()}</dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      {/* More Like This Poster Row */}
      {related.length > 0 && (
        <section className="max-w-[1440px] mx-auto px-4 sm:px-8 pt-12 space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white">More Like This</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
            {related.slice(0, 12).map((rel) => (
              <button
                key={rel.id}
                type="button"
                onClick={() => onSelectRelated(rel)}
                className="group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition cursor-pointer"
              >
                <div
                  className={`relative overflow-hidden bg-[#181824] ${
                    rel.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
                  }`}
                >
                  {rel.posterUrl && (
                    <img
                      src={rel.posterUrl}
                      alt={rel.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  )}
                  {rel.rating && (
                    <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[10px] font-bold">
                      <Star className="w-2.5 h-2.5 fill-amber-300" />
                      {rel.rating.toFixed(1)}
                    </span>
                  )}
                </div>
                <div className="p-2.5">
                  <p className="text-xs font-semibold text-white truncate group-hover:text-[#F41E83]">
                    {rel.title}
                  </p>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    {rel.year ? `${rel.year} · ` : ''}
                    {rel.genre}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
