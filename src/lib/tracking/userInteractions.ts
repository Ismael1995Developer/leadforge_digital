export interface UserInteraction {
  pageViews: number;
  clicks: number;
  itemViews: number;
  totalValue: number; // Soma dos valores dos itens visualizados
  lastInteraction: Date;
  interactionsByPage: {
    [page: string]: {
      views: number;
      clicks: number;
      itemViews: number;
    };
  };
}

export type PageType = "ecommerce" | "servicos" | "produtos-digitais";

export function getUserInteractions(): UserInteraction {
  if (typeof window === "undefined") {
    return getDefaultInteractions();
  }

  const stored = localStorage.getItem("userInteractions");
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      return {
        ...parsed,
        lastInteraction: new Date(parsed.lastInteraction),
      };
    } catch {
      return getDefaultInteractions();
    }
  }

  return getDefaultInteractions();
}

export function trackPageView(pageType: PageType, path: string) {
  const interactions = getUserInteractions();
  interactions.pageViews++;
  interactions.lastInteraction = new Date();

  if (!interactions.interactionsByPage[path]) {
    interactions.interactionsByPage[path] = {
      views: 0,
      clicks: 0,
      itemViews: 0,
    };
  }
  interactions.interactionsByPage[path].views++;

  saveInteractions(interactions);
}

export function trackClick(pageType: PageType, path: string) {
  const interactions = getUserInteractions();
  interactions.clicks++;
  interactions.lastInteraction = new Date();

  if (!interactions.interactionsByPage[path]) {
    interactions.interactionsByPage[path] = {
      views: 0,
      clicks: 0,
      itemViews: 0,
    };
  }
  interactions.interactionsByPage[path].clicks++;

  saveInteractions(interactions);
}

export function trackItemView(pageType: PageType, path: string, value: number) {
  const interactions = getUserInteractions();
  interactions.itemViews++;
  interactions.totalValue += value;
  interactions.lastInteraction = new Date();

  if (!interactions.interactionsByPage[path]) {
    interactions.interactionsByPage[path] = {
      views: 0,
      clicks: 0,
      itemViews: 0,
    };
  }
  interactions.interactionsByPage[path].itemViews++;

  saveInteractions(interactions);
}

function saveInteractions(interactions: UserInteraction) {
  if (typeof window !== "undefined") {
    localStorage.setItem("userInteractions", JSON.stringify(interactions));
  }
}

function getDefaultInteractions(): UserInteraction {
  return {
    pageViews: 0,
    clicks: 0,
    itemViews: 0,
    totalValue: 0,
    lastInteraction: new Date(),
    interactionsByPage: {},
  };
}
