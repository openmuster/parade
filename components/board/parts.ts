'use client'

import { createParts } from '@ui-sdk/react/primitive'
import { taskBoard } from './task-board'

export const { Root: TaskBoardRoot, Column: TaskBoardColumn, Card: TaskBoardCard } = createParts(taskBoard, { root: 'div', column: 'div', card: 'div' })
