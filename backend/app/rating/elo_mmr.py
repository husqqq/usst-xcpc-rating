"""Faithful Python implementation of EbTech/Elo-MMR (SimpleEloMMR).

Reference:
- Paper: "Elo-MMR: A Rating System for Massive Multiplayer Competitions" (arXiv:2101.00400)
- Source: https://github.com/EbTech/Elo-MMR (multi-skill/src/systems/simple_elo_mmr.rs & common/)

Key choices tailored for USST XCPC freshman training:
- Initial rating mu_0 = 1400.0 (configurable per season)
- NO newcomer smoothing / display ramp: displayed rating is round(mu) directly (c = 0).
- Full chronological replay (non-incremental): any edit/delete recalculates cleanly.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Callable

from app.rating.base import (
    ContestReplayInput,
    RatingAlgorithm,
    RatingChangeOutput,
)

TANH_MULTIPLIER = math.pi / math.sqrt(3.0)  # ~1.8137993642342178
SECS_PER_DAY = 86400.0


@dataclass
class GaussianRating:
    mu: float
    sig: float

    def with_noise(self, sig_noise: float) -> GaussianRating:
        return GaussianRating(mu=self.mu, sig=math.hypot(self.sig, sig_noise))


@dataclass
class TanhTerm:
    mu: float
    w_arg: float
    w_out: float

    @classmethod
    def from_rating(cls, rating: GaussianRating) -> TanhTerm:
        w = TANH_MULTIPLIER / rating.sig
        return cls(mu=rating.mu, w_arg=w * 0.5, w_out=w)

    def get_weight(self) -> float:
        return self.w_arg * self.w_out * 2.0 / (TANH_MULTIPLIER * TANH_MULTIPLIER)

    def base_values(self, x: float) -> tuple[float, float]:
        z = (x - self.mu) * self.w_arg
        # Clamp z to avoid cosh overflow for extreme x
        if z > 300.0:
            return (-self.w_out, 0.0)
        if z < -300.0:
            return (self.w_out, 0.0)
        t = math.tanh(z)
        val = -t * self.w_out
        sech2 = 1.0 - t * t
        val_prime = -sech2 * self.w_arg * self.w_out
        return (val, val_prime)


def solve_newton(
    bounds: tuple[float, float],
    fn: Callable[[float], tuple[float, float]],
    tol: float = 1e-6,
    max_iter: int = 100,
) -> float:
    """Bracketed Newton-Raphson solver for a monotonic function on [lo, hi]."""
    lo, hi = bounds
    f_lo, _ = fn(lo)
    f_hi, _ = fn(hi)

    # Determine monotonicity direction (Elo-MMR uses strictly decreasing or increasing)
    if f_lo == 0.0:
        return lo
    if f_hi == 0.0:
        return hi
    if (f_lo > 0.0 and f_hi > 0.0) or (f_lo < 0.0 and f_hi < 0.0):
        return lo if abs(f_lo) < abs(f_hi) else hi

    increasing = f_lo < f_hi
    x = 0.5 * (lo + hi)

    for _ in range(max_iter):
        val, deriv = fn(x)
        if abs(val) < tol or (hi - lo) < tol:
            return x
        if (val < 0.0) == increasing:
            lo = x
        else:
            hi = x

        if deriv != 0.0:
            candidate = x - val / deriv
            if lo < candidate < hi:
                x = candidate
                continue
        x = 0.5 * (lo + hi)

    return x


def robust_average(terms: list[TanhTerm], offset: float, slope: float) -> float:
    """Find unique root of strictly increasing function:
    offset + slope * x + sum_i w_out_i * tanh(w_arg_i * (x - mu_i)) = 0
    """

    def f(x: float) -> tuple[float, float]:
        s = offset + slope * x
        sp = slope
        for term in terms:
            z = (x - term.mu) * term.w_arg
            if z > 300.0:
                t = 1.0
            elif z < -300.0:
                t = -1.0
            else:
                t = math.tanh(z)
            s += t * term.w_out
            sp += (1.0 - t * t) * term.w_arg * term.w_out
        return (s, sp)

    return solve_newton((-6000.0, 9000.0), f)


@dataclass
class EloMMRPlayer:
    normal_factor: GaussianRating
    approx_posterior: GaussianRating
    logistic_factors: list[TanhTerm] = field(default_factory=list)
    times_played: int = 0
    last_time_seconds: int = 0

    @classmethod
    def create(cls, mu_0: float, sig_0: float, timestamp_seconds: int) -> EloMMRPlayer:
        init = GaussianRating(mu=mu_0, sig=sig_0)
        return cls(
            normal_factor=GaussianRating(mu=init.mu, sig=init.sig),
            approx_posterior=GaussianRating(mu=init.mu, sig=init.sig),
            logistic_factors=[],
            times_played=0,
            last_time_seconds=timestamp_seconds,
        )

    def add_noise_best(self, sig_noise: float, transfer_speed: float = 1.0) -> None:
        if sig_noise <= 0.0:
            return
        new_posterior = self.approx_posterior.with_noise(sig_noise)
        decay = (self.approx_posterior.sig / new_posterior.sig) ** 2
        transfer = decay**transfer_speed
        self.approx_posterior = new_posterior

        wt_norm_old = self.normal_factor.sig ** (-2)
        wt_from_norm_old = transfer * wt_norm_old
        wt_logistic = sum(term.get_weight() for term in self.logistic_factors)
        wt_from_transfers = (1.0 - transfer) * (wt_norm_old + wt_logistic)
        wt_total = wt_from_norm_old + wt_from_transfers

        self.normal_factor.mu = (
            wt_from_norm_old * self.normal_factor.mu
            + wt_from_transfers * self.approx_posterior.mu
        ) / wt_total
        self.normal_factor.sig = (decay * wt_total) ** (-0.5)
        factor_scale = transfer * decay
        for term in self.logistic_factors:
            term.w_out *= factor_scale

    def update_rating_with_logistic(
        self, performance: GaussianRating, max_history: int = 1000
    ) -> None:
        if len(self.logistic_factors) >= max_history:
            oldest = self.logistic_factors.pop(0)
            wn = self.normal_factor.sig ** (-2)
            wl = oldest.get_weight()
            self.normal_factor.mu = (wn * self.normal_factor.mu + wl * oldest.mu) / (wn + wl)
            self.normal_factor.sig = (wn + wl) ** (-0.5)

        self.logistic_factors.append(TanhTerm.from_rating(performance))

        normal_weight = self.normal_factor.sig ** (-2)
        new_mu = robust_average(
            self.logistic_factors,
            offset=-self.normal_factor.mu * normal_weight,
            slope=normal_weight,
        )
        new_sig = (self.approx_posterior.sig ** (-2) + performance.sig ** (-2)) ** (-0.5)
        self.approx_posterior = GaussianRating(mu=new_mu, sig=new_sig)
        self.times_played += 1


class EloMMRAlgorithm(RatingAlgorithm):
    """EbTech/Elo-MMR (SimpleEloMMR) without newcomer smoothing."""

    name = "elo_mmr"

    def __init__(self, initial_rating: int = 1400, config: dict[str, Any] | None = None) -> None:
        super().__init__(initial_rating=initial_rating, config=config)
        cfg = self.config
        self.sig_0: float = float(cfg.get("sig_0", 350.0))
        self.weight_limit: float = float(cfg.get("weight_limit", 0.2))
        self.sig_limit: float = float(cfg.get("sig_limit", 80.0))
        self.drift_per_day: float = float(cfg.get("drift_per_day", 0.0))
        self.split_ties: bool = bool(cfg.get("split_ties", True))
        self.transfer_speed: float = float(cfg.get("transfer_speed", 1.0))
        self.perf_ceiling: float = float(cfg.get("perf_ceiling", 10000.0))
        self.history_len: int = int(cfg.get("history_len", 1000))

    def _compute_sig_perf(self, weight: float) -> float:
        discrete_perf = (1.0 + 1.0 / weight) * (self.sig_limit**2)
        continuous_perf = self.drift_per_day / weight
        return math.sqrt(discrete_perf + continuous_perf)

    def _compute_sig_drift(self, weight: float, delta_secs: float) -> float:
        discrete_drift = weight * (self.sig_limit**2)
        continuous_drift = self.drift_per_day * max(0.0, delta_secs) / SECS_PER_DAY
        return math.sqrt(discrete_drift + continuous_drift)

    def replay_season(self, contests: list[ContestReplayInput]) -> list[RatingChangeOutput]:
        players: dict[int, EloMMRPlayer] = {}
        all_changes: list[RatingChangeOutput] = []

        for contest in contests:
            if len(contest.standings) < 2:
                continue

            # Sort standings by rank ascending (stable)
            ordered = sorted(contest.standings, key=lambda s: (s.rank, s.user_id))
            n = len(ordered)

            # Compute tie intervals [lo, hi] for each position
            intervals: list[tuple[int, int]] = [(0, 0)] * n
            idx = 0
            while idx < n:
                j = idx
                while j + 1 < n and ordered[j + 1].rank == ordered[idx].rank:
                    j += 1
                for k in range(idx, j + 1):
                    intervals[k] = (idx, j)
                idx = j + 1

            # Outcome-free contest (everyone tied): skip rating update
            if intervals[0][1] + 1 >= n:
                continue

            eff_weight = max(1e-4, contest.weight * self.weight_limit)
            sig_perf = self._compute_sig_perf(eff_weight)

            # Snapshot pre-contest displayed ratings and apply drift before building opponent terms
            old_displayed: list[int] = []
            contest_players: list[EloMMRPlayer] = []
            tanh_terms: list[TanhTerm] = []

            for item in ordered:
                player = players.get(item.user_id)
                if player is None:
                    player = EloMMRPlayer.create(
                        mu_0=self.initial_rating,
                        sig_0=self.sig_0,
                        timestamp_seconds=contest.timestamp_seconds,
                    )
                    players[item.user_id] = player
                    delta_secs = 0.0
                else:
                    delta_secs = float(max(0, contest.timestamp_seconds - player.last_time_seconds))
                    player.last_time_seconds = contest.timestamp_seconds

                old_displayed.append(round(player.approx_posterior.mu))
                sig_drift = self._compute_sig_drift(eff_weight, delta_secs)
                player.add_noise_best(sig_drift, self.transfer_speed)
                tanh_terms.append(TanhTerm.from_rating(player.approx_posterior.with_noise(sig_perf)))
                contest_players.append(player)

            tie_mul = 1.0 if self.split_ties else 2.0

            # Compute performance rating mu_perf for every contestant in parallel semantics
            mu_perfs: list[float] = []
            for pos in range(n):
                lo, hi = intervals[pos]

                def perf_fn(x: float, _lo: int = lo, _hi: int = hi) -> tuple[float, float]:
                    s = 0.0
                    sp = 0.0
                    for opp_idx in range(n):
                        term = tanh_terms[opp_idx]
                        v, vp = term.base_values(x)
                        if opp_idx < _lo:
                            # Lost to opponent
                            s += v - term.w_out
                            sp += vp
                        elif opp_idx > _hi:
                            # Beat opponent
                            s += v + term.w_out
                            sp += vp
                        else:
                            # Tied with opponent (including self)
                            s += tie_mul * v
                            sp += tie_mul * vp
                    return (s, sp)

                mu_perf = min(solve_newton((-6000.0, 9000.0), perf_fn), self.perf_ceiling)
                mu_perfs.append(mu_perf)

            # Apply Bayesian logistic update and record RatingChangeOutput (NO smoothing)
            for pos, item in enumerate(ordered):
                player = contest_players[pos]
                mu_perf = mu_perfs[pos]
                player.update_rating_with_logistic(
                    GaussianRating(mu=mu_perf, sig=sig_perf),
                    max_history=self.history_len,
                )
                old_r = old_displayed[pos]
                new_r = round(player.approx_posterior.mu)
                all_changes.append(
                    RatingChangeOutput(
                        contest_id=contest.contest_id,
                        user_id=item.user_id,
                        rank=item.rank,
                        old_rating=old_r,
                        new_rating=new_r,
                        delta=new_r - old_r,
                        perf_rating=round(mu_perf),
                        mu_after=player.approx_posterior.mu,
                        sig_after=player.approx_posterior.sig,
                    )
                )

        return all_changes
