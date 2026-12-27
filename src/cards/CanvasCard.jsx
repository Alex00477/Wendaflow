import React, {memo,useMemo} from 'react';
import {CardContent} from './CardContent.jsx';
import {sameCardProps} from '../canvas/visibility.mjs';
import {prepareDiagramSvg} from '../components/mermaidMarkdown.mjs';
import {svgToDataUrl} from '../components/svgDataUrl.mjs';

// All visual dependencies are explicit. Event dispatch uses the latest parent
// commit, so memoized cards never retain old selection, mode or editor state.
export const CanvasCard=memo(function CanvasCard({node,runtime,renderData,uiLanguage,showThinking,tabIndex,className,style,view}){
  const diagramSrc=useMemo(()=>node.type==='diagram' && typeof node.diagramSvg==='string'
    ? svgToDataUrl(prepareDiagramSvg(node.diagramSvg)) : null,[node.type,node.diagramSvg]);
  return <article tabIndex={tabIndex} aria-label={view.displayTitle}
    data-node-id={node.id} data-node-x={node.x} data-node-y={node.y} data-tree-edge={node.edgeKind}
    className={className} style={style}
    onPointerDown={event=>runtime.current.pointerDown(event,node)}
    onClick={event=>runtime.current.click(event)}
    onDoubleClick={event=>runtime.current.doubleClick(event,node)}
    onContextMenu={event=>runtime.current.contextMenu(event,node)}>
    {node.type === 'diagram' && typeof node.diagramSvg === 'string' ? (
      <>
        <div
          className="diagram-node-content"
          role="img"
          aria-label={node.title || 'Diagram'}
        >
          <img
            src={diagramSrc}
            alt=""
            draggable={false}
          />
        </div>
        <button
          type="button"
          className="diagram-resize-handle"
          aria-label="Resize diagram proportionally"
          title="Resize diagram proportionally"
          onPointerDown={event => runtime.current.actions.beginResize(event,node)}
          onClick={event => event.stopPropagation()}
        />
      </>
    ) : (
      <CardContent node={node} view={view} actions={renderData.actions} piModelChoices={renderData.piModelChoices}
        helpers={{...renderData.helpers,shouldShowNodeThinking:()=>showThinking}}
        copy={renderData.copy} tr={renderData.tr} systemText={renderData.systemText} uiLanguage={uiLanguage}/>
    )}
  </article>;
},sameCardProps);
