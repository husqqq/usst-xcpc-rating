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

        def number(key: str, default: float) -> float:
            value = cfg.get(key, default)
            try:
                result = float(value)
            except (TypeError, ValueError, OverflowError) as exc:
                raise ValueError(f"{key} must be a finite number") from exc
            if isinstance(value, bool) or not math.isfinite(result):
                raise ValueError(f"{key} must be a finite number")
            return result

        self.sig_0 = number("sig_0", 350.0)
        self.weight_limit = number("weight_limit", 0.2)
        self.sig_limit = number("sig_limit", 80.0)
        self.drift_per_day = number("drift_per_day", 0.0)
        self.split_ties = bool(cfg.get("split_ties", True))
        self.transfer_speed = number("transfer_speed", 1.0)
        self.perf_ceiling = number("perf_ceiling", 10000.0)
        history_len = number("history_len", 1000)
        if not history_len.is_integer() or history_len < 1:
            raise ValueError("history_len must be a positive integer")
        self.history_len = int(history_len)
        for key, value in (
            ("sig_0", self.sig_0),
            ("weight_limit", self.weight_limit),
            ("sig_limit", self.sig_limit),
            ("beta", number("beta", 1.0)),
        ):
            if value <= 0:
                raise ValueError(f"{key} must be positive")
        if self.drift_per_day < 0:
            raise ValueError("drift_per_day must be nonnegative")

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

            # Award-tier contests use Ordered-Threshold (Censored-Tier) Elo-MMR so large
            # award buckets (e.g. 10 players all getting 省一) NEVER penalize the top players!
            if contest.scoring_mode == "award":
                all_changes.extend(
                    self._update_award_censored_round(
                        contest=contest,
                        ordered=ordered,
                        contest_players=contest_players,
                        old_displayed=old_displayed,
                        sig_perf=sig_perf,
                    )
                )
                continue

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

    def _update_award_censored_round(
        self,
        contest: ContestReplayInput,
        ordered: list[Any],
        contest_players: list[EloMMRPlayer],
        old_displayed: list[int],
        sig_perf: float,
    ) -> list[RatingChangeOutput]:
        """Ordered-Threshold (Censored-Tier) Elo-MMR for award-only contests.

        Within-tier order is unobserved (censored), NOT a draw:
        - Top tier (e.g. 省一): one-sided lower bound P(perf > tau_0) -> delta >= 0 always.
        - Middle tier (e.g. 省二): interval observation P(tau_lo < perf < tau_hi).
        - Bottom tier (e.g. 未获奖): one-sided upper bound P(perf < tau_{K-2}) -> delta <= 0 always.
        """
        unique_ranks = sorted({item.rank for item in ordered})
        num_tiers = len(unique_ranks)
        if num_tiers < 2:
            return []

        rank_to_tier = {r: idx for idx, r in enumerate(unique_ranks)}
        tier_counts = [0] * num_tiers
        for item in ordered:
            tier_counts[rank_to_tier[item.rank]] += 1

        # Precompute total pre-contest performance scale per participant
        player_tot_params: list[tuple[float, float]] = []
        for p in contest_players:
            tot_sig = math.hypot(p.approx_posterior.sig, sig_perf)
            player_tot_params.append((p.approx_posterior.mu, TANH_MULTIPLIER / tot_sig))

        # Solve K-1 strictly decreasing tier cutoffs tau_0 > tau_1 > ... > tau_{K-2}
        thresholds: list[float] = []
        cum_above = 0
        for k in range(num_tiers - 1):
            cum_above += tier_counts[k]
            target_above = float(cum_above)

            def cutoff_fn(tau: float, _target: float = target_above) -> tuple[float, float]:
                s = 0.0
                sp = 0.0
                for mu_j, w_j in player_tot_params:
                    z = 0.5 * w_j * (mu_j - tau)
                    if z > 300.0:
                        t = 1.0
                    elif z < -300.0:
                        t = -1.0
                    else:
                        t = math.tanh(z)
                    s += 0.5 + 0.5 * t
                    sp -= 0.25 * w_j * (1.0 - t * t)
                return (s - _target, sp)

            thresholds.append(solve_newton((-6000.0, 9000.0), cutoff_fn))

        w_perf = TANH_MULTIPLIER / sig_perf
        round_changes: list[RatingChangeOutput] = []

        for pos, item in enumerate(ordered):
            player = contest_players[pos]
            tier = rank_to_tier[item.rank]

            mu_prior = player.approx_posterior.mu
            sig_prior = player.approx_posterior.sig
            w_prior = sig_prior ** (-2)

            tau_hi = thresholds[tier - 1] if tier > 0 else None
            tau_lo = thresholds[tier] if tier < num_tiers - 1 else None

            def map_grad_hess(
                x: float,
                _mu: float = mu_prior,
                _wp: float = w_prior,
                _tlo: float | None = tau_lo,
                _thi: float | None = tau_hi,
            ) -> tuple[float, float]:
                # Exact gradient & Hessian of log-posterior (strictly concave)
                g = -(x - _mu) * _wp
                h = -_wp

                if _tlo is not None:
                    z_lo = 0.5 * w_perf * (x - _tlo)
                    t_lo = 1.0 if z_lo > 300.0 else (-1.0 if z_lo < -300.0 else math.tanh(z_lo))
                    g += 0.5 * w_perf * (1.0 - t_lo)
                    h -= 0.25 * w_perf * w_perf * (1.0 - t_lo * t_lo)

                if _thi is not None:
                    z_hi = 0.5 * w_perf * (x - _thi)
                    t_hi = 1.0 if z_hi > 300.0 else (-1.0 if z_hi < -300.0 else math.tanh(z_hi))
                    g -= 0.5 * w_perf * (1.0 + t_hi)
                    h -= 0.25 * w_perf * w_perf * (1.0 - t_hi * t_hi)

                return (g, h)

            x_map = solve_newton((-6000.0, 9000.0), map_grad_hess)
            _, h_map = map_grad_hess(x_map)
            new_sig = (-h_map) ** (-0.5) if h_map < 0.0 else sig_prior
            new_sig = max(self.sig_limit * 0.5, min(sig_prior, new_sig))

            # Update player posterior via Laplace Gaussian collapse (preserves continuity for future rounds)
            new_rating_obj = GaussianRating(mu=x_map, sig=new_sig)
            player.approx_posterior = new_rating_obj
            player.normal_factor = GaussianRating(mu=x_map, sig=new_sig)
            player.logistic_factors.clear()
            player.times_played += 1

            # Intuitive display performance rating for the tier
            if tau_lo is not None and tau_hi is not None:
                perf_display = round(0.5 * (tau_lo + tau_hi))
            elif tau_lo is not None:
                # Top tier: cleared tau_lo
                perf_display = max(round(x_map), round(tau_lo + 0.5 * sig_perf))
            else:
                # Bottom tier: below tau_hi
                assert tau_hi is not None
                perf_display = min(round(x_map), round(tau_hi - 0.5 * sig_perf))

            old_r = old_displayed[pos]
            new_r = round(x_map)
            round_changes.append(
                RatingChangeOutput(
                    contest_id=contest.contest_id,
                    user_id=item.user_id,
                    rank=item.rank,
                    old_rating=old_r,
                    new_rating=new_r,
                    delta=new_r - old_r,
                    perf_rating=perf_display,
                    mu_after=x_map,
                    sig_after=new_sig,
                )
            )

        return round_changes
