import { fetchSearch } from "../data/api";
import { findDefaultPosition } from "../data/slider";
import { AREA_ID } from "../settings";
import { text } from "../theme/text";
import { buildApiSelection, hasSelection } from "./selection";
import { describeError, showToast, store } from "./store";

// Every change of the selection starts a search for the pixels similar to it. Every search
// gets the next number, so the answer to an older one that arrives late doesn't replace a
// newer one.

let latestSearch = 0;

/** Search again whenever the selection changes, for as long as the page is open. */
export function startSearching(): void {
  store.subscribe((state, previous) => {
    if (
      state.polygons !== previous.polygons ||
      state.cells !== previous.cells ||
      state.similar !== previous.similar ||
      state.classParts !== previous.classParts
    ) {
      runSearch();
    }
  });
}

/** Search for the pixels similar to the selection, or forget the search when nothing is selected. A new search starts the slider at its default position. */
async function runSearch(): Promise<void> {
  const state = store.getState();
  const number = ++latestSearch;
  if (!state.release || !hasSelection(state)) {
    store.setState({ search: null, searching: false });
    return;
  }
  store.setState({ searching: true });
  try {
    const result = await fetchSearch(
      AREA_ID,
      buildApiSelection(state, state.release.metadata),
      state.release.metadata,
    );
    if (number === latestSearch) {
      store.setState({
        search: result,
        searching: false,
        sliderPosition: findDefaultPosition(result.slider),
      });
    }
  } catch (error) {
    if (number === latestSearch) {
      store.setState({ searching: false });
      showToast(text.toasts.searchFailed(describeError(error)));
    }
  }
}
