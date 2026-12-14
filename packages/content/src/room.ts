import type { RoomObjectState } from '@murder-loop-ai/shared';

export const initialRoomObjects: Record<string, RoomObjectState> = {
  package: {
    id: 'package',
    name: '标记模糊的包裹',
    location: 'desk',
    visible: true,
    inspected: false,
    state: {
      opened: false,
      photographed: false,
      hiddenAt: null,
      restored: false,
    },
  },
  package_old_book: {
    id: 'package_old_book',
    name: '藏有账页的旧笔记本',
    location: 'package',
    visible: false,
    inspected: false,
    state: {
      detailsChecked: false,
    },
  },
  package_medicine_blister: {
    id: 'package_medicine_blister',
    name: '包裹里的手写账页',
    location: 'package',
    visible: false,
    inspected: false,
    state: {
      detailsChecked: false,
    },
  },
  package_numeric_note: {
    id: 'package_numeric_note',
    name: '圈出23:47的纸条',
    location: 'package',
    visible: false,
    inspected: false,
    state: {
      detailsChecked: false,
    },
  },
  front_door: {
    id: 'front_door',
    name: '入户门',
    location: 'entry',
    visible: true,
    inspected: false,
    state: {
      locked: false,
      chainLocked: false,
      barricaded: false,
      scratched: false,
      opened: false,
    },
  },
  window: {
    id: 'window',
    name: '窗户',
    location: 'bedroom_wall',
    visible: true,
    inspected: false,
    state: {
      locked: false,
      curtainClosed: false,
      checked: false,
    },
  },
  phone: {
    id: 'phone',
    name: '手机',
    location: 'desk',
    visible: true,
    inspected: false,
    state: {
      muted: false,
      recording: false,
      battery: 100,
    },
  },
  phone_charger: {
    id: 'phone_charger',
    name: '手机充电器',
    location: 'desk',
    visible: true,
    inspected: false,
    state: {
      pluggedIn: false,
    },
  },
  chair: {
    id: 'chair',
    name: '椅子',
    location: 'desk',
    visible: true,
    inspected: false,
    state: {
      movedToDoor: false,
    },
  },
  closet: {
    id: 'closet',
    name: '衣柜',
    location: 'bedroom',
    visible: true,
    inspected: false,
    state: {
      checked: false,
    },
  },
  bed: {
    id: 'bed',
    name: '床和床底',
    location: 'bedroom',
    visible: true,
    inspected: false,
    state: {
      checkedUnder: false,
    },
  },
  bathroom: {
    id: 'bathroom',
    name: '卫生间',
    location: 'inside_room',
    visible: true,
    inspected: false,
    state: {
      doorLocked: false,
      waterTankChecked: false,
    },
  },
};
