"""Calculation of fidelity, which compares a search over codebook vectors with the raw search.

Class queries are scored against the class labels of the evaluation pixels,
and band queries by how much the most similar pixels of the two searches agree.
"""

from dataclasses import dataclass

import numpy as np
import pandas as pd


# CLASS SCORING
def get_precision_recall(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> tuple[np.ndarray, np.ndarray]:
    """Return the precision and recall of one query at every score bin."""
    # Clip the similarities to -1…1, since rounding can put the similarity of identical vectors just above 1
    clipped: np.ndarray = np.clip(a=similarities, a_min=-1, a_max=1)
    # Count the positive pixels and all pixels in each bin (score_bins)
    positives, _ = np.histogram(a=clipped[is_positive], bins=score_bins, range=(-1, 1))
    all_pixels, _ = np.histogram(a=clipped, bins=score_bins, range=(-1, 1))
    # Add up the counts from the top bin down, which gives the pixels retrieved at each threshold
    true_positives: np.ndarray = np.cumsum(a=positives[::-1])
    retrieved: np.ndarray = np.cumsum(a=all_pixels[::-1])
    # Keep the thresholds that retrieve at least one positive, where both are above 0
    retrieves_a_positive: np.ndarray = true_positives > 0
    precision: np.ndarray = (
        true_positives[retrieves_a_positive] / retrieved[retrieves_a_positive]
    )
    recall: np.ndarray = true_positives[retrieves_a_positive] / is_positive.sum()
    return precision, recall


def get_best_f1(
    precision: np.ndarray, recall: np.ndarray
) -> tuple[float, float, float]:
    """Return the highest F1 (and its precision and recall) over all thresholds of one query."""
    # Calculate F1 (the harmonic mean of precision and recall) at every threshold
    f1: np.ndarray = 2 * precision * recall / (precision + recall)
    # Find the first threshold from the top with the highest F1
    best_threshold: int = int(np.argmax(a=f1))
    return (
        float(f1[best_threshold]),
        float(precision[best_threshold]),
        float(recall[best_threshold]),
    )


def get_average_precision(precision: np.ndarray, recall: np.ndarray) -> float:
    """Return the average precision of one query (aka. the area under its precision-recall curve)."""
    # Calculate the recall each threshold adds to the one above it (from 0 at the top)
    added_recall: np.ndarray = np.diff(a=recall, prepend=0)
    # Sum the precision weighted by the added recall
    return float(np.sum(a=added_recall * precision))


def get_class_retrieval(
    similarities: np.ndarray, is_positive: np.ndarray, score_bins: int
) -> dict[str, float]:
    """Return how well a search from one query retrieves the pixels of its class.

    Gives the best F1 with the precision and recall at its threshold, and the average
    precision over all thresholds.
    """
    # Calculate precision and recall at every threshold
    precision, recall = get_precision_recall(
        similarities=similarities, is_positive=is_positive, score_bins=score_bins
    )
    # Find the best F1 and summarise all thresholds by the average precision
    best_f1, precision_at_best_f1, recall_at_best_f1 = get_best_f1(
        precision=precision, recall=recall
    )
    return {
        "best_f1": best_f1,
        "precision_at_best_f1": precision_at_best_f1,
        "recall_at_best_f1": recall_at_best_f1,
        "average_precision": get_average_precision(precision=precision, recall=recall),
    }


def get_class_answers(
    class_names: pd.Series,
    query_vectors: np.ndarray,
    evaluation_vectors: np.ndarray,
    is_class: dict[str, np.ndarray],
    score_bins: int,
) -> pd.DataFrame:
    """Return how well a search retrieves each class query's class.

    With raw vectors it scores the raw search, with a model's approximations the model.
    is_class marks for each class the evaluation pixels inside its polygons.
    """
    answers: list[dict[str, float]] = [
        get_class_retrieval(
            # Similarity of every evaluation pixel to the query (cosine, as both are unit vectors)
            similarities=evaluation_vectors @ query_vector,
            is_positive=is_class[class_name],
            score_bins=score_bins,
        )
        for class_name, query_vector in zip(class_names, query_vectors, strict=True)
    ]
    return pd.DataFrame(data=answers)


# RARITY BAND SCORING
def get_share_sizes(shares_percent: list[float], pixel_count: int) -> list[int]:
    """Return how many pixels each share in shares_percent holds, out of pixel_count pixels."""
    return [round(share / 100 * pixel_count) for share in shares_percent]


def find_most_similar_pixels(
    similarities: np.ndarray, pixel_ids: np.ndarray, shares_percent: list[float]
) -> list[np.ndarray]:
    """Return for each share in shares_percent the pixels a search retrieves, the most similar share of all pixels.

    Pixels as similar as the last one of a share are retrieved too, since a similarity
    threshold can't separate them, so a share can hold a few more pixels than its size.
    """
    # Calculate how many pixels each share holds
    share_sizes: list[int] = get_share_sizes(
        shares_percent=shares_percent, pixel_count=len(similarities)
    )
    # Find the similarities of the most similar pixels (enough for the largest share), unordered
    largest_size: int = max(share_sizes)
    top_unordered: np.ndarray = np.partition(a=similarities, kth=-largest_size)[
        -largest_size:
    ]
    # Sort them, most similar first
    top_similarities: np.ndarray = np.sort(a=top_unordered)[::-1]
    # Retrieve every pixel at least as similar as the last pixel of each share
    return [
        pixel_ids[similarities >= top_similarities[size - 1]] for size in share_sizes
    ]


def get_same_size_f1(raw_retrieved: np.ndarray, model_retrieved: np.ndarray) -> float:
    """Return how much the pixels retrieved by two searches of the same size agree, from 0 (none in common) to 1 (identical)."""
    # Count the pixels both searches retrieve
    retrieved_by_both: int = len(
        np.intersect1d(ar1=raw_retrieved, ar2=model_retrieved, assume_unique=True)
    )
    # Calculate F1, which for two sets of pixels is twice the shared pixels over both sizes
    return 2 * retrieved_by_both / (len(raw_retrieved) + len(model_retrieved))


def get_band_answers(
    raw_rankings: pd.Series,
    query_vectors: np.ndarray,
    evaluation_vectors: np.ndarray,
    evaluation_ids: np.ndarray,
    shares_percent: list[float],
) -> pd.DataFrame:
    """Return how much a model's most similar pixels agree with the raw search's, one row per band query.

    Gives one column per share (e.g. same_size_f1_0.1) and their mean (same_size_f1).
    raw_rankings holds each query's evaluation pixels by raw similarity, most similar first.
    """
    share_sizes: list[int] = get_share_sizes(
        shares_percent=shares_percent, pixel_count=len(evaluation_ids)
    )
    answers: list[dict[str, float]] = []
    for raw_ranking, query_vector in zip(raw_rankings, query_vectors, strict=True):
        # Retrieve the model's most similar pixels at every share
        model_retrieved_per_share: list[np.ndarray] = find_most_similar_pixels(
            similarities=evaluation_vectors @ query_vector,
            pixel_ids=evaluation_ids,
            shares_percent=shares_percent,
        )
        # Compare each with the raw search's pixels of the same share, the start of its ranking
        answers.append(
            {
                f"same_size_f1_{share:g}": get_same_size_f1(
                    raw_retrieved=raw_ranking[:size], model_retrieved=model_retrieved
                )
                for share, size, model_retrieved in zip(
                    shares_percent, share_sizes, model_retrieved_per_share, strict=True
                )
            }
        )
    share_columns: pd.DataFrame = pd.DataFrame(data=answers)
    # Average over the shares, each counting equally
    return share_columns.assign(same_size_f1=share_columns.mean(axis=1))


# FIDELITY SCORE
@dataclass(frozen=True)
class ModelScores:
    """All scores of one model on the benchmark's queries, per query and in total."""

    # One row per class query with class_name, raw_best_f1 and model_best_f1
    class_scores: pd.DataFrame
    # One row per band query with band and same_size_f1 (its mean over the shares)
    band_scores: pd.DataFrame
    # C, how well the model finds the classes compared with the raw search
    class_retrieval: float
    # B, how much the model's most similar pixels agree with the raw search's
    same_size_overlap: float
    # F, the fidelity score (half C and half B)
    fidelity: float
    # The range F would likely fall in with other queries (low, high), from the bootstrap
    fidelity_interval: tuple[float, float]


def get_class_ratios(class_scores: pd.DataFrame) -> pd.Series:
    """Return for each class how well the model finds it compared with the raw search (1 = as well).

    A class where the model beats the raw search is capped at 1.
    """
    # Average the best F1 of the raw search and of the model over each class's queries
    class_means: pd.DataFrame = class_scores.groupby(by="class_name")[
        ["raw_best_f1", "model_best_f1"]
    ].mean()
    # Divide the model's by the raw search's, capped at 1
    return (class_means["model_best_f1"] / class_means["raw_best_f1"]).clip(upper=1)


def get_band_overlaps(band_scores: pd.DataFrame) -> pd.Series:
    """Return for each rarity band how much the model's most similar pixels agree with the raw search's."""
    # Average the same-size F1 over each band's queries
    return band_scores.groupby(by="band")["same_size_f1"].mean()


def get_class_retrieval_score(class_scores: pd.DataFrame) -> float:
    """Return C, the mean over the classes of how well the model finds them (1 = as well as the raw search)."""
    return float(get_class_ratios(class_scores=class_scores).mean())


def get_band_overlap_score(band_scores: pd.DataFrame) -> float:
    """Return B, the mean over the rarity bands of how much the most similar pixels agree, each band counting equally."""
    return float(get_band_overlaps(band_scores=band_scores).mean())


def get_fidelity(class_scores: pd.DataFrame, band_scores: pd.DataFrame) -> float:
    """Return the fidelity score F, half C and half B."""
    return (
        get_class_retrieval_score(class_scores=class_scores)
        + get_band_overlap_score(band_scores=band_scores)
    ) / 2


def draw_bootstrap_rows(groups: pd.Series, rng: np.random.Generator) -> pd.Index:
    """Return the rows of one bootstrap resample, which draws each class's or band's queries again with replacement."""
    return (
        groups.groupby(by=groups).sample(frac=1, replace=True, random_state=rng).index
    )


def get_fidelity_interval(
    class_scores: pd.DataFrame,
    band_scores: pd.DataFrame,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> tuple[float, float]:
    """Return the range F would likely fall in if other queries had been drawn (a bootstrap interval)."""
    resampled_fidelities: list[float] = []
    for _ in range(resamples):
        # Draw the queries again with replacement, within each class and each band
        class_rows: pd.Index = draw_bootstrap_rows(
            groups=class_scores["class_name"], rng=rng
        )
        band_rows: pd.Index = draw_bootstrap_rows(groups=band_scores["band"], rng=rng)
        # Calculate F on the resampled queries
        resampled_fidelities.append(
            get_fidelity(
                class_scores=class_scores.loc[class_rows],
                band_scores=band_scores.loc[band_rows],
            )
        )
    # Keep the middle share of the resampled values (95 % at a confidence of 0.95)
    tail_percent: float = (1 - confidence) / 2 * 100
    low, high = np.percentile(
        a=resampled_fidelities, q=[tail_percent, 100 - tail_percent]
    )
    return float(low), float(high)


def get_score_totals(model_scores: ModelScores) -> dict[str, float]:
    """Return a model's C, B, F and the interval of F by name, as the runs table and metrics file list them."""
    fidelity_low, fidelity_high = model_scores.fidelity_interval
    return {
        "class_retrieval": model_scores.class_retrieval,
        "same_size_overlap": model_scores.same_size_overlap,
        "fidelity": model_scores.fidelity,
        "fidelity_low": fidelity_low,
        "fidelity_high": fidelity_high,
    }


def score_model(
    class_scores: pd.DataFrame,
    band_scores: pd.DataFrame,
    resamples: int,
    confidence: float,
    rng: np.random.Generator,
) -> ModelScores:
    """Return all scores of one model from its score on every class and band query."""
    return ModelScores(
        class_scores=class_scores,
        band_scores=band_scores,
        class_retrieval=get_class_retrieval_score(class_scores=class_scores),
        same_size_overlap=get_band_overlap_score(band_scores=band_scores),
        fidelity=get_fidelity(class_scores=class_scores, band_scores=band_scores),
        fidelity_interval=get_fidelity_interval(
            class_scores=class_scores,
            band_scores=band_scores,
            resamples=resamples,
            confidence=confidence,
            rng=rng,
        ),
    )
