// A map with one moving point. The pictures come from OpenStreetMap, which therefore
// knows which part of the world somebody looks at, but not who.

import React, {memo, useEffect, useMemo, useRef, useState} from 'react';
import {Image, PanResponder, Pressable, StyleSheet, Text, View} from 'react-native';
import {LocateFixed, Minus, Plus} from 'lucide-react-native';

import {version} from '../../package.json';
import type {Position} from '../lib/live';
import {useColors} from '../theme/theme';

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
/** The map servers want to know which app is asking. */
const HEADERS = {'User-Agent': `TerminalChat/${version} (Android)`};
const COPYRIGHT = 'https://www.openstreetmap.org/copyright';

type Place = Pick<Position, 'latitude' | 'longitude'>;
interface Point {
  x: number;
  y: number;
}

/** Points on the flat map of the whole world, which is one wide and one high. */
function toMap({latitude, longitude}: Place): Point {
  const rad = (Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180;
  return {x: (longitude + 180) / 360, y: (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2};
}

const metresPerDot = (latitude: number, zoom: number) =>
  (40_075_016.686 * Math.cos((latitude * Math.PI) / 180)) / (TILE * 2 ** zoom);

const Tile = memo(function Tile({z, x, y, left, top}: {z: number; x: number; y: number; left: number; top: number}) {
  return (
    <Image
      source={{uri: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, headers: HEADERS}}
      style={[styles.tile, {left, top}]}
      fadeDuration={0}
    />
  );
});

interface Props {
  position: Position | null;
  /** The position is not up to date. */
  old: boolean;
  onOpenLink: (url: string) => void;
}

export function LiveMap({position, old, onOpenLink}: Props) {
  const colors = useColors();
  const [size, setSize] = useState({width: 0, height: 0});
  const [zoom, setZoom] = useState(16);
  /** What is in the middle; null follows the position. */
  const [middle, setMiddle] = useState<Point | null>(null);
  const place = useMemo(() => position && toMap(position), [position]);
  const centre = middle ?? place;
  const scale = TILE * 2 ** zoom;

  // Moving the map with a finger.
  const now = useRef({centre, scale});
  useEffect(() => {
    now.current = {centre, scale};
  });
  const from = useRef<Point | null>(null);
  // eslint-disable-next-line react-hooks/refs -- they are read when the finger moves
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, {dx, dy}) => Math.abs(dx) + Math.abs(dy) > 4,
      onPanResponderGrant: () => {
        from.current = now.current.centre;
      },
      onPanResponderMove: (_, {dx, dy}) => {
        if (!from.current) return;
        const {x, y} = from.current;
        const s = now.current.scale;
        setMiddle({x: x - dx / s, y: Math.max(0, Math.min(1, y - dy / s))});
      },
    }),
  );

  const tiles: React.ReactNode[] = [];
  // The corner of the screen, on the map.
  const corner = centre && {x: Math.round(centre.x * scale - size.width / 2), y: Math.round(centre.y * scale - size.height / 2)};
  if (corner && size.width) {
    const count = 2 ** zoom;
    for (let y = Math.floor(corner.y / TILE); y * TILE < corner.y + size.height; y++) {
      if (y < 0 || y >= count) continue;
      for (let x = Math.floor(corner.x / TILE); x * TILE < corner.x + size.width; x++) {
        const column = ((x % count) + count) % count;
        tiles.push(<Tile key={`${zoom}/${x}/${y}`} z={zoom} x={column} y={y} left={x * TILE} top={y * TILE} />);
      }
    }
  }
  const radius = position ? Math.min(2000, position.accuracy / metresPerDot(position.latitude, zoom)) : 0;
  const point = old ? colors.fgFaint : '#1a73e8';

  const button = (label: string, Icon: typeof Plus, run: () => void, off = false) => (
    <Pressable
      style={[
        styles.button,
        {backgroundColor: colors.bgElevated, borderColor: colors.line, borderRadius: colors.radius, opacity: off ? 0.5 : 1},
      ]}
      onPress={run}
      disabled={off}
      accessibilityLabel={label}>
      <Icon size={21} color={colors.fg} />
    </Pressable>
  );

  return (
    <View
      style={[styles.map, {backgroundColor: colors.bg}]}
      onLayout={e => setSize(e.nativeEvent.layout)}
      {...pan.panHandlers}>
      {corner && (
        <View style={[styles.world, {transform: [{translateX: -corner.x}, {translateY: -corner.y}]}]}>
          {tiles}
          {place && (
            <>
              {radius > 9 && (
                <View
                  style={[
                    styles.around,
                    {
                      left: place.x * scale - radius,
                      top: place.y * scale - radius,
                      width: radius * 2,
                      height: radius * 2,
                      borderRadius: radius,
                      borderColor: point,
                    },
                  ]}
                />
              )}
              <View
                style={[styles.point, {left: place.x * scale - 9, top: place.y * scale - 9, backgroundColor: point}]}
                accessibilityLabel="Position"
              />
            </>
          )}
        </View>
      )}
      <View style={styles.buttons}>
        {button('Closer', Plus, () => setZoom(z => Math.min(MAX_ZOOM, z + 1)), zoom === MAX_ZOOM)}
        {button('Farther', Minus, () => setZoom(z => Math.max(MIN_ZOOM, z - 1)), zoom === MIN_ZOOM)}
        {button('Follow', LocateFixed, () => setMiddle(null), !middle)}
      </View>
      <Pressable style={styles.copyright} onPress={() => onOpenLink(COPYRIGHT)}>
        <Text style={styles.copyrightText}>© OpenStreetMap contributors</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  map: {flex: 1, overflow: 'hidden'},
  world: {position: 'absolute', left: 0, top: 0},
  tile: {position: 'absolute', width: TILE, height: TILE},
  around: {position: 'absolute', borderWidth: 1, backgroundColor: 'rgba(26, 115, 232, 0.15)'},
  point: {position: 'absolute', width: 18, height: 18, borderRadius: 9, borderWidth: 3, borderColor: '#ffffff'},
  buttons: {position: 'absolute', right: 12, bottom: 36, gap: 8},
  button: {width: 44, height: 44, borderWidth: 1, alignItems: 'center', justifyContent: 'center'},
  copyright: {position: 'absolute', right: 0, bottom: 0, backgroundColor: 'rgba(255, 255, 255, 0.8)', paddingHorizontal: 6, paddingVertical: 2},
  copyrightText: {fontSize: 11, color: '#333333'},
});
