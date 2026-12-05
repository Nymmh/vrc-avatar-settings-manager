export interface TileOutfit {
  id: number
  uqid: string
  name: string
  nsfw: boolean
}

// what a tile can do besides apply
export type TileAction = 'color' | 'copy' | 'update' | 'delete'

// these two ask twice
export type ArmAction = 'update' | 'delete'
